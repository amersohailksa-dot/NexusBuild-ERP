import {
  collection,
  doc,
  serverTimestamp,
  runTransaction,
  setDoc,
  updateDoc,
  deleteDoc,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  ref,
  getDownloadURL,
  deleteObject,
  getMetadata,
  getBlob,
} from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db, storage, handleFirestoreError, isQuotaExceededError, formatFirestoreErrorMessage, OperationType } from '../firebase/config';
import {
  AuditAction,
  DocumentCategory,
  ErpDateFormat,
  ErpDocument,
  ErpThemeId,
  InventoryBalance,
  POStatus,
  PasswordResetRequestStatus,
  PoSerialReservation,
  Project,
  ProjectSetting,
  ProjectStatus,
  PurchaseOrderLine,
  ReturnCondition,
  StockIssue,
  StockItem,
  StockReceipt,
  StockReturn,
  SupplierRecord,
  SupplierStatus,
  SystemSettings,
  UserInvite,
  UserProfile,
  UserRole,
} from '../types/erp';
import {
  cleanItemDescription,
  generateNextItemCode,
  generateTxRef,
  getTodayISO,
  parseDateInputToISO,
  round2,
  safeEmailId,
  sanitizeDocId,
  truncateStr,
} from '../utils/formatters';
import {
  PO_SERIAL_LEASE_TTL_MS,
  PO_SERIAL_LOOKAHEAD,
  computeCommitCandidates,
  computePoResequencePlan,
  computeReservationBaseCandidate,
  computeSequentialPoSerialBatch,
  getMaxActivePoSerial,
  normalizeLeasesMap,
  parsePositivePoSerial,
  pickFirstUnclaimedCandidate,
  prunePoSerialLeases,
} from '../utils/poSerial';
import {
  CompressionStage,
  DocumentOptimizationResult,
  MAX_DOC_UPLOAD_BYTES,
  optimizeBufferForStorage,
  optimizeFileForUpload,
} from '../utils/documentCompression';
import {
  mergeInventoryBalancesForTransfer,
  normalizeProjectCode,
} from '../utils/projectConsolidation';

export interface ActorInfo {
  uid: string;
  displayName: string;
  email: string;
  username?: string;
  role?: UserRole;
}

function actorAuditFields(actor: ActorInfo): Record<string, unknown> {
  return {
    userId: auth.currentUser?.uid || actor.uid,
    userName: truncateStr(actor.displayName || actor.email, 120),
    ...(actor.username?.trim() ? { username: truncateStr(actor.username.trim(), 60) } : {}),
    ...(actor.role ? { userRole: actor.role } : {}),
  };
}

function makeDocId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function makeBalanceId(projectId: string, itemCode: string, poNumber: string, unitPrice: number): string {
  const priceKey = String(round2(unitPrice)).replace('.', '_');
  return sanitizeDocId(`bal_${projectId}_${itemCode}_${poNumber}_${priceKey}`);
}

export function makeReorderId(projectId: string, itemCode: string): string {
  return sanitizeDocId(`ro_${projectId}_${itemCode}`);
}

export async function logAudit(params: {
  actor: ActorInfo;
  action: AuditAction;
  moduleName: string;
  recordId: string;
  txRef: string;
  previousValues?: unknown;
  updatedValues?: unknown;
  documentRef?: string;
  reason?: string;
  projectId?: string;
  projectCode?: string;
}): Promise<void> {
  const id = makeDocId('aud');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      ...actorAuditFields(params.actor),
      action: params.action,
      moduleName: truncateStr(params.moduleName, 60),
      recordId: truncateStr(params.recordId, 128),
      txRef: truncateStr(params.txRef, 80),
      previousValues: truncateStr(JSON.stringify(params.previousValues ?? {}), 3900),
      updatedValues: truncateStr(JSON.stringify(params.updatedValues ?? {}), 3900),
      ...(params.documentRef?.trim() ? { documentRef: truncateStr(params.documentRef.trim(), 300) } : {}),
      ...(params.projectId?.trim() ? { projectId: truncateStr(params.projectId.trim(), 128) } : {}),
      ...(params.projectCode?.trim() ? { projectCode: truncateStr(params.projectCode.trim(), 40) } : {}),
      reason: truncateStr(params.reason || 'Standard ERP Operation', 500),
      timestamp: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditLogs/${id}`);
  }
}

// ============================================================================
// SYSTEM SETTINGS
// ============================================================================

export const DEFAULT_SYSTEM_SETTINGS: Omit<SystemSettings, 'id' | 'updatedBy' | 'updatedAt'> = {
  companyName: 'MEP Specialized Systems',
  companyAddress: 'Al-Olaya Industrial District, Riyadh',
  currencySymbol: 'SAR',
  defaultVatPercent: 15,
  expiryWarningDays: 30,
  departments: ['HVAC', 'Electrical', 'Plumbing', 'Fire Fighting', 'Civil', 'Instrumentation', 'BMS / Low Current'],
  uoms: ['PCS', 'MTR', 'SET', 'BOX', 'KG', 'LTR', 'ROLL', 'LOT', 'LENGTH', 'BAG'],
  manufacturers: ['Mueller Industries', 'Schneider Electric', 'ABB', 'Grundfos', 'York', 'Victaulic', 'Hilti', 'Ducab'],
  suppliers: ['Gulf MEP Supplies Co.', 'Al-Futtaim Engineering Trading', 'Arabian Industrial Distributors', 'Modern Electro-Mech Co.'],
};

export async function saveSystemSettings(
  actor: ActorInfo,
  data: Omit<SystemSettings, 'id' | 'updatedBy' | 'updatedAt'>,
  previous?: SystemSettings | null
): Promise<void> {
  try {
    await setDoc(doc(db, 'systemSettings', 'global'), {
      companyName: truncateStr(data.companyName.trim(), 160),
      companyAddress: truncateStr(data.companyAddress?.trim() || '', 300),
      currencySymbol: truncateStr(data.currencySymbol.trim() || 'SAR', 10),
      defaultVatPercent: round2(Math.max(0, Math.min(100, Number(data.defaultVatPercent)))),
      expiryWarningDays: Math.max(1, Math.min(365, Math.round(Number(data.expiryWarningDays)))),
      departments: data.departments.slice(0, 50),
      uoms: data.uoms.slice(0, 50),
      manufacturers: data.manufacturers.slice(0, 100),
      suppliers: data.suppliers.slice(0, 100),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actor,
      action: previous ? 'UPDATE' : 'CREATE',
      moduleName: 'Settings',
      recordId: 'global',
      txRef: generateTxRef('CFG'),
      previousValues: previous ? { vat: previous.defaultVatPercent, company: previous.companyName } : {},
      updatedValues: { vat: data.defaultVatPercent, company: data.companyName },
      reason: 'Updated global system configuration',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'systemSettings/global');
  }
}

export async function saveAppearanceSettings(
  actor: ActorInfo,
  themeId: ErpThemeId,
  previousThemeId?: ErpThemeId,
  customColors?: Partial<Record<ErpThemeId, import('../types/erp').ThemeCustomColors>>
): Promise<void> {
  try {
    const cleanOverrides = customColors && Object.keys(customColors).length > 0 ? customColors : null;
    const payload: Record<string, unknown> = {
      themeId,
      updatedBy: actor.uid,
      updatedByName: truncateStr(actor.displayName || actor.email, 120),
      updatedAt: serverTimestamp(),
    };
    if (cleanOverrides) {
      payload.customColors = cleanOverrides;
    }

    await setDoc(doc(db, 'systemSettings', 'appearance'), payload);
    await logAudit({
      actor,
      action: previousThemeId ? 'UPDATE' : 'CREATE',
      moduleName: 'Settings',
      recordId: 'appearance',
      txRef: generateTxRef('THM'),
      previousValues: previousThemeId ? { themeId: previousThemeId } : {},
      updatedValues: {
        themeId,
        customizedThemes: cleanOverrides ? Object.keys(cleanOverrides) : [],
      },
      reason: cleanOverrides
        ? `Applied theme "${themeId}" with custom color palette`
        : `Applied application theme "${themeId}"`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'systemSettings/appearance');
  }
}

export async function saveDateFormatSettings(
  actor: ActorInfo,
  dateFormat: ErpDateFormat,
  previousDateFormat?: ErpDateFormat
): Promise<void> {
  try {
    await setDoc(doc(db, 'systemSettings', 'dateFormat'), {
      dateFormat,
      updatedBy: actor.uid,
      updatedByName: truncateStr(actor.displayName || actor.email, 120),
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actor,
      action: previousDateFormat ? 'UPDATE' : 'CREATE',
      moduleName: 'Settings',
      recordId: 'dateFormat',
      txRef: generateTxRef('DFMT'),
      previousValues: previousDateFormat ? { dateFormat: previousDateFormat } : {},
      updatedValues: { dateFormat },
      reason: `Changed global date display format to "${dateFormat}"`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'systemSettings/dateFormat');
  }
}

export async function fetchLegacyConsolidationState(): Promise<boolean> {
  try {
    const snap = await getDocFromServer(doc(db, 'systemSettings', 'migrations')).catch(() =>
      getDoc(doc(db, 'systemSettings', 'migrations'))
    );
    if (!snap.exists()) return false;
    return Boolean((snap.data() as { legacy17_0002Consolidated?: unknown }).legacy17_0002Consolidated);
  } catch {
    return false;
  }
}

export async function markLegacyConsolidationDone(actor: ActorInfo): Promise<void> {
  try {
    await setDoc(doc(db, 'systemSettings', 'migrations'), {
      legacy17_0002Consolidated: true,
      consolidatedAt: serverTimestamp(),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Unable to persist migration marker:', error);
  }
}

export function getDefaultProjectSetting(
  project: Project,
  systemSettings: Pick<SystemSettings, 'defaultVatPercent' | 'expiryWarningDays'>
): Omit<ProjectSetting, 'id' | 'updatedBy' | 'updatedAt'> {
  return {
    projectId: project.id,
    projectCode: project.projectCode,
    defaultVatPercent: systemSettings.defaultVatPercent ?? 15,
    expiryWarningDays: systemSettings.expiryWarningDays ?? 30,
    lowStockAlertsEnabled: true,
    poNumberPrefix: `PO-${project.projectCode}`,
    dnNumberPrefix: `DN-${project.projectCode}`,
    sirNumberPrefix: `SIR-${project.projectCode}`,
    warehouseLocation: project.location || '',
    projectNotes: '',
  };
}

export async function saveProjectSettings(
  actor: ActorInfo,
  project: Project,
  data: Omit<ProjectSetting, 'id' | 'projectId' | 'projectCode' | 'updatedBy' | 'updatedAt'>,
  previous?: ProjectSetting | null
): Promise<void> {
  try {
    await setDoc(doc(db, 'projectSettings', project.id), {
      projectId: project.id,
      projectCode: truncateStr(project.projectCode, 40),
      defaultVatPercent: round2(Math.max(0, Math.min(100, Number(data.defaultVatPercent)))),
      expiryWarningDays: Math.max(1, Math.min(365, Math.round(Number(data.expiryWarningDays)))),
      lowStockAlertsEnabled: Boolean(data.lowStockAlertsEnabled),
      poNumberPrefix: truncateStr(data.poNumberPrefix?.trim() || '', 30),
      dnNumberPrefix: truncateStr(data.dnNumberPrefix?.trim() || '', 30),
      sirNumberPrefix: truncateStr(data.sirNumberPrefix?.trim() || '', 30),
      warehouseLocation: truncateStr(data.warehouseLocation?.trim() || '', 160),
      projectNotes: truncateStr(data.projectNotes?.trim() || '', 500),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actor,
      action: previous ? 'UPDATE' : 'CREATE',
      moduleName: 'Settings',
      recordId: project.id,
      txRef: generateTxRef('PCFG'),
      projectId: project.id,
      projectCode: project.projectCode,
      previousValues: previous
        ? {
            vat: previous.defaultVatPercent,
            expiryWarningDays: previous.expiryWarningDays,
            lowStockAlertsEnabled: previous.lowStockAlertsEnabled,
          }
        : {},
      updatedValues: {
        projectCode: project.projectCode,
        vat: data.defaultVatPercent,
        expiryWarningDays: data.expiryWarningDays,
        lowStockAlertsEnabled: data.lowStockAlertsEnabled,
      },
      reason: `Updated project-specific settings for ${project.projectCode}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `projectSettings/${project.id}`);
  }
}

// ============================================================================
// PROJECTS
// ============================================================================

export async function createProject(
  actor: ActorInfo,
  input: Omit<Project, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const code = input.projectCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
  const id = sanitizeDocId(`prj_${code}_${Date.now().toString(36)}`);
  const txRef = generateTxRef('PRJ');
  try {
    const existingSnap = await getDocs(query(collection(db, 'projects'), where('projectCode', '==', code)));
    if (!existingSnap.empty) {
      throw new Error(`Project Code "${code}" already exists.`);
    }
    const payload = {
      projectCode: truncateStr(code, 40),
      projectName: truncateStr(input.projectName.trim(), 160),
      location: truncateStr(input.location.trim(), 160),
      clientName: truncateStr(input.clientName.trim(), 160),
      projectManager: truncateStr(input.projectManager.trim(), 120),
      status: input.status,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'projects', id), payload);
    await logAudit({
      actor,
      action: 'CREATE',
      moduleName: 'Project Management',
      recordId: id,
      txRef,
      projectId: id,
      projectCode: code,
      previousValues: {},
      updatedValues: { projectCode: code, projectName: input.projectName, status: input.status },
      reason: 'Created new construction/MEP project',
    });
    return id;
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) throw error;
    handleFirestoreError(error, OperationType.CREATE, `projects/${id}`);
  }
}

export async function updateProject(
  actor: ActorInfo,
  project: Project,
  updates: Omit<Project, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const code = updates.projectCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
  const cleanName = truncateStr(updates.projectName.trim(), 160);
  const txRef = generateTxRef('PRJ');
  try {
    await updateDoc(doc(db, 'projects', project.id), {
      projectCode: truncateStr(code, 40),
      projectName: cleanName,
      location: truncateStr(updates.location.trim(), 160),
      clientName: truncateStr(updates.clientName.trim(), 160),
      projectManager: truncateStr(updates.projectManager.trim(), 120),
      status: updates.status,
      updatedAt: serverTimestamp(),
    });
    if (
      normalizeProjectCode(code) !== normalizeProjectCode(project.projectCode) ||
      cleanName !== project.projectName.trim()
    ) {
      await syncAndConsolidateProjectRecords(actor, {
        id: project.id,
        projectCode: truncateStr(code, 40),
        projectName: cleanName,
      });
    }
    await logAudit({
      actor,
      action: 'UPDATE',
      moduleName: 'Project Management',
      recordId: project.id,
      txRef,
      projectId: project.id,
      projectCode: code,
      previousValues: { projectCode: project.projectCode, projectName: project.projectName, status: project.status },
      updatedValues: { projectCode: code, projectName: cleanName, status: updates.status },
      reason: 'Updated project details',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `projects/${project.id}`);
  }
}

export interface ProjectSyncResult {
  updatedRecords: number;
  mergedBalances: number;
  deletedDuplicateProjects: number;
  resequencedPo: boolean;
}

const projectSyncInFlight = new Map<string, Promise<ProjectSyncResult>>();

export async function syncAndConsolidateProjectRecords(
  actor: ActorInfo,
  targetProject: Pick<Project, 'id' | 'projectCode' | 'projectName'>,
  options?: {
    legacyCodes?: string[];
    deleteDuplicateProjects?: boolean;
  }
): Promise<ProjectSyncResult> {
  const targetId = (targetProject.id || '').trim();
  const targetCode = truncateStr(normalizeProjectCode(targetProject.projectCode), 40);
  const targetName = truncateStr((targetProject.projectName || targetCode).trim(), 160);
  if (!targetId || !targetCode) {
    return { updatedRecords: 0, mergedBalances: 0, deletedDuplicateProjects: 0, resequencedPo: false };
  }

  const inflightKey = `${targetId}::${targetCode}`;
  const existingRun = projectSyncInFlight.get(inflightKey);
  if (existingRun) {
    return existingRun;
  }

  const runPromise = (async (): Promise<ProjectSyncResult> => {
    const legacyCodeList = Array.from(
      new Set((options?.legacyCodes || []).map((c) => c.trim()).filter(Boolean))
    );
    const legacyCodeUpperSet = new Set(legacyCodeList.map((c) => normalizeProjectCode(c)));
    const queryCodeVariants = Array.from(
      new Set([
        ...legacyCodeList,
        ...legacyCodeList.map((c) => c.toUpperCase()),
        ...legacyCodeList.map((c) => c.toLowerCase()),
      ])
    );

    const allProjectsSnap = await getDocsFromServer(collection(db, 'projects')).catch(() =>
      getDocs(collection(db, 'projects'))
    );
    const sourceProjectIds: string[] = [];
    allProjectsSnap.forEach((pDoc) => {
      if (pDoc.id === targetId) return;
      const data = pDoc.data() as { projectCode?: string };
      if (legacyCodeUpperSet.has(normalizeProjectCode(data.projectCode))) {
        sourceProjectIds.push(pDoc.id);
      }
    });
    const sourceProjectIdSet = new Set(sourceProjectIds);

    const fetchMatchingDocs = async (colName: string) => {
      const map = new Map<string, { ref: ReturnType<typeof doc>; data: Record<string, unknown> }>();
      const queries = [
        query(collection(db, colName), where('projectId', '==', targetId)),
        ...sourceProjectIds.map((pid) => query(collection(db, colName), where('projectId', '==', pid))),
        ...queryCodeVariants.map((code) => query(collection(db, colName), where('projectCode', '==', code))),
      ];
      const snaps = await Promise.all(
        queries.map((q) => getDocsFromServer(q).catch(() => getDocs(q).catch(() => null)))
      );
      snaps.forEach((snap) => {
        snap?.docs.forEach((d) => {
          map.set(d.id, { ref: d.ref, data: d.data() as Record<string, unknown> });
        });
      });
      return map;
    };

    const [poMap, balMap, recMap, issMap, retMap, roMap, docMap] = await Promise.all([
      fetchMatchingDocs('purchaseOrders'),
      fetchMatchingDocs('inventoryBalances'),
      fetchMatchingDocs('stockReceipts'),
      fetchMatchingDocs('stockIssues'),
      fetchMatchingDocs('stockReturns'),
      fetchMatchingDocs('reorderSettings'),
      fetchMatchingDocs('documents'),
    ]);

    const matchesMigrationScope = (data: Record<string, unknown>): boolean => {
      const pid = String(data.projectId || '').trim();
      const pcode = normalizeProjectCode(String(data.projectCode || ''));
      if (pid === targetId) {
        return pcode !== targetCode;
      }
      return sourceProjectIdSet.has(pid) || legacyCodeUpperSet.has(pcode);
    };

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    let updatedRecords = 0;
    let mergedBalances = 0;
    let poMovedAcrossProject = false;

    const commitOpsInBatches = async (
      pendingOps: Array<(batch: ReturnType<typeof writeBatch>) => void>,
      chunkSize = 200
    ) => {
      for (let i = 0; i < pendingOps.length; i += chunkSize) {
        const batch = writeBatch(db);
        for (const fn of pendingOps.slice(i, i + chunkSize)) {
          fn(batch);
        }
        await batch.commit();
      }
    };

    // 1. Consolidate Inventory Balances first so receipts/issues/returns can remap balanceId if merged
    const targetBalanceState = new Map<string, InventoryBalance>();
    balMap.forEach((entry, id) => {
      const bal = entry.data as unknown as InventoryBalance;
      if (String(entry.data.projectId || '') === targetId) {
        targetBalanceState.set(id, { ...bal, id });
      }
    });

    const balanceIdRemap = new Map<string, string>();
    const existingTargetIdsInDb = new Set<string>(targetBalanceState.keys());
    const pendingBalanceWrites = new Map<
      string,
      { isNew: boolean; payload: Record<string, unknown> }
    >();

    balMap.forEach((entry, id) => {
      const bal = entry.data as unknown as InventoryBalance;
      const pid = String(entry.data.projectId || '').trim();
      const pcode = normalizeProjectCode(String(entry.data.projectCode || ''));
      const needsCodeSyncOnly = pid === targetId && pcode !== targetCode;
      const needsTransfer =
        pid !== targetId && (sourceProjectIdSet.has(pid) || legacyCodeUpperSet.has(pcode));

      if (!needsTransfer && !needsCodeSyncOnly) return;

      const canonicalId = makeBalanceId(targetId, bal.itemCode, bal.poNumber, Number(bal.unitPrice) || 0);
      if (pid === targetId && id === canonicalId) {
        if (!pendingBalanceWrites.has(canonicalId)) {
          pendingBalanceWrites.set(canonicalId, {
            isNew: false,
            payload: {
              projectCode: targetCode,
              updatedAt: serverTimestamp(),
            },
          });
        }
        updatedRecords += 1;
        return;
      }

      const existingTarget = targetBalanceState.get(canonicalId);

      if (existingTarget) {
        const merged = mergeInventoryBalancesForTransfer(existingTarget, bal);
        const updatedTarget: InventoryBalance = {
          ...existingTarget,
          projectId: targetId,
          projectCode: targetCode,
          ...merged,
        };
        targetBalanceState.set(canonicalId, updatedTarget);
        const existedInDb = existingTargetIdsInDb.has(canonicalId);
        const payload: Record<string, unknown> = existedInDb
          ? {
              projectId: targetId,
              projectCode: targetCode,
              stockInTotalQty: merged.stockInTotalQty,
              grossStockOutQty: merged.grossStockOutQty,
              acceptedReturnQty: merged.acceptedReturnQty,
              netStockOutQty: merged.netStockOutQty,
              balanceQty: merged.balanceQty,
              inventoryValue: merged.inventoryValue,
              expiryDate: merged.expiryDate,
              updatedAt: serverTimestamp(),
            }
          : {
              projectId: targetId,
              projectCode: targetCode,
              itemCode: updatedTarget.itemCode,
              itemDescription: updatedTarget.itemDescription,
              department: updatedTarget.department,
              manufacturer: updatedTarget.manufacturer,
              supplierName: updatedTarget.supplierName,
              poNumber: updatedTarget.poNumber,
              uom: updatedTarget.uom,
              unitPrice: round2(Number(updatedTarget.unitPrice) || 0),
              stockInTotalQty: merged.stockInTotalQty,
              grossStockOutQty: merged.grossStockOutQty,
              acceptedReturnQty: merged.acceptedReturnQty,
              netStockOutQty: merged.netStockOutQty,
              balanceQty: merged.balanceQty,
              inventoryValue: merged.inventoryValue,
              ...(merged.expiryDate ? { expiryDate: merged.expiryDate } : {}),
              updatedAt: serverTimestamp(),
            };
        pendingBalanceWrites.set(canonicalId, { isNew: !existedInDb, payload });
        ops.push((batch) => {
          batch.delete(entry.ref);
        });
        balanceIdRemap.set(id, canonicalId);
        mergedBalances += 1;
        updatedRecords += 1;
      } else {
        const newTargetPayload: Record<string, unknown> = {
          projectId: targetId,
          projectCode: targetCode,
          itemCode: bal.itemCode,
          itemDescription: bal.itemDescription,
          department: bal.department,
          manufacturer: bal.manufacturer,
          supplierName: bal.supplierName,
          poNumber: bal.poNumber,
          uom: bal.uom,
          unitPrice: round2(Number(bal.unitPrice) || 0),
          stockInTotalQty: round2(Number(bal.stockInTotalQty) || 0),
          grossStockOutQty: round2(Number(bal.grossStockOutQty) || 0),
          acceptedReturnQty: round2(Number(bal.acceptedReturnQty) || 0),
          netStockOutQty: round2(Number(bal.netStockOutQty) || 0),
          balanceQty: round2(Number(bal.balanceQty) || 0),
          inventoryValue: round2(Number(bal.inventoryValue) || 0),
          updatedAt: serverTimestamp(),
        };
        if (bal.expiryDate) {
          newTargetPayload.expiryDate = bal.expiryDate;
        }
        targetBalanceState.set(canonicalId, {
          ...bal,
          id: canonicalId,
          projectId: targetId,
          projectCode: targetCode,
        });
        pendingBalanceWrites.set(canonicalId, { isNew: true, payload: newTargetPayload });
        ops.push((batch) => {
          batch.delete(entry.ref);
        });
        balanceIdRemap.set(id, canonicalId);
        updatedRecords += 1;
      }
    });

    pendingBalanceWrites.forEach((writeSpec, canonicalId) => {
      const targetRef = doc(db, 'inventoryBalances', canonicalId);
      ops.push((batch) => {
        if (writeSpec.isNew) {
          batch.set(targetRef, writeSpec.payload);
        } else {
          batch.update(targetRef, writeSpec.payload);
        }
      });
    });

    // 2. Purchase Orders
    poMap.forEach((entry) => {
      if (!matchesMigrationScope(entry.data)) return;
      if (String(entry.data.projectId || '') !== targetId) {
        poMovedAcrossProject = true;
      }
      ops.push((batch) => {
        batch.update(entry.ref, {
          projectId: targetId,
          projectCode: targetCode,
          updatedAt: serverTimestamp(),
        });
      });
      updatedRecords += 1;
    });

    // 3. Stock Receipts (Note: schema does NOT allow updatedAt)
    recMap.forEach((entry) => {
      const curBalId = String(entry.data.balanceId || '');
      const nextBalId = balanceIdRemap.get(curBalId);
      if (!matchesMigrationScope(entry.data) && !nextBalId) return;
      ops.push((batch) => {
        batch.update(entry.ref, {
          projectId: targetId,
          projectCode: targetCode,
          ...(nextBalId ? { balanceId: nextBalId } : {}),
        });
      });
      updatedRecords += 1;
    });

    // 4. Stock Issues
    issMap.forEach((entry) => {
      const curBalId = String(entry.data.balanceId || '');
      const nextBalId = balanceIdRemap.get(curBalId);
      if (!matchesMigrationScope(entry.data) && !nextBalId) return;
      ops.push((batch) => {
        batch.update(entry.ref, {
          projectId: targetId,
          projectCode: targetCode,
          ...(nextBalId ? { balanceId: nextBalId } : {}),
          updatedAt: serverTimestamp(),
        });
      });
      updatedRecords += 1;
    });

    // 5. Stock Returns
    retMap.forEach((entry) => {
      const curBalId = String(entry.data.balanceId || '');
      const nextBalId = balanceIdRemap.get(curBalId);
      if (!matchesMigrationScope(entry.data) && !nextBalId) return;
      ops.push((batch) => {
        batch.update(entry.ref, {
          projectId: targetId,
          projectCode: targetCode,
          ...(nextBalId ? { balanceId: nextBalId } : {}),
          updatedAt: serverTimestamp(),
        });
      });
      updatedRecords += 1;
    });

    // 6. Reorder Settings
    const targetReorderState = new Map<string, { itemCode: string; reorderLevel: number }>();
    roMap.forEach((entry, id) => {
      if (String(entry.data.projectId || '') === targetId) {
        targetReorderState.set(id, {
          itemCode: String(entry.data.itemCode || ''),
          reorderLevel: Number(entry.data.reorderLevel) || 0,
        });
      }
    });

    roMap.forEach((entry) => {
      if (!matchesMigrationScope(entry.data)) return;
      const pid = String(entry.data.projectId || '').trim();
      const itemCode = String(entry.data.itemCode || '').trim();
      const canonicalRoId = makeReorderId(targetId, itemCode);
      if (pid === targetId) {
        ops.push((batch) => {
          batch.update(entry.ref, {
            projectCode: targetCode,
            updatedBy: actor.uid,
            updatedAt: serverTimestamp(),
          });
        });
        updatedRecords += 1;
        return;
      }

      const targetRoRef = doc(db, 'reorderSettings', canonicalRoId);
      const existingRo = targetReorderState.get(canonicalRoId);
      const srcLevel = Number(entry.data.reorderLevel) || 0;
      if (existingRo) {
        if (existingRo.reorderLevel <= 0 && srcLevel > 0) {
          existingRo.reorderLevel = srcLevel;
          ops.push((batch) => {
            batch.update(targetRoRef, {
              projectCode: targetCode,
              reorderLevel: srcLevel,
              updatedBy: actor.uid,
              updatedAt: serverTimestamp(),
            });
          });
        }
        ops.push((batch) => {
          batch.delete(entry.ref);
        });
      } else {
        targetReorderState.set(canonicalRoId, { itemCode, reorderLevel: srcLevel });
        ops.push((batch) => {
          batch.set(targetRoRef, {
            projectId: targetId,
            projectCode: targetCode,
            itemCode,
            itemDescription: truncateStr(String(entry.data.itemDescription || itemCode), 300),
            reorderLevel: Math.max(0, round2(srcLevel)),
            updatedBy: actor.uid,
            updatedAt: serverTimestamp(),
          });
          batch.delete(entry.ref);
        });
      }
      updatedRecords += 1;
    });

    // 7. Documents (Note: schema does NOT allow updatedAt)
    docMap.forEach((entry) => {
      const pid = String(entry.data.projectId || '').trim();
      const pname = String(entry.data.projectName || '').trim();
      const needsNameSync = pid === targetId && targetName && pname !== targetName;
      if (!matchesMigrationScope(entry.data) && !needsNameSync) return;
      ops.push((batch) => {
        batch.update(entry.ref, {
          projectId: targetId,
          projectCode: targetCode,
          projectName: targetName,
        });
      });
      updatedRecords += 1;
    });

    // 8. Project Settings & Stock Items optional projectId references
    const targetSettingRef = doc(db, 'projectSettings', targetId);
    const targetSettingSnap = await getDocFromServer(targetSettingRef).catch(() =>
      getDoc(targetSettingRef).catch(() => null)
    );
    if (targetSettingSnap && targetSettingSnap.exists()) {
      const psData = targetSettingSnap.data() as { projectCode?: string };
      if (normalizeProjectCode(psData.projectCode) !== targetCode) {
        ops.push((batch) => {
          batch.update(targetSettingRef, {
            projectCode: targetCode,
            updatedBy: actor.uid,
            updatedAt: serverTimestamp(),
          });
        });
        updatedRecords += 1;
      }
    }

    if (sourceProjectIds.length > 0) {
      const stockItemSnaps = await Promise.all(
        sourceProjectIds.map((pid) =>
          getDocs(query(collection(db, 'stockItems'), where('projectId', '==', pid))).catch(() => null)
        )
      );
      stockItemSnaps.forEach((snap) => {
        snap?.docs.forEach((d) => {
          ops.push((batch) => {
            batch.update(d.ref, {
              projectId: targetId,
              updatedAt: serverTimestamp(),
            });
          });
          updatedRecords += 1;
        });
      });
    }

    await commitOpsInBatches(ops, 150);

    // 9. Resequence PO serials on target project if any POs were transferred across projectIds
    let resequencedPo = false;
    if (poMovedAcrossProject || sourceProjectIds.length > 0) {
      resequencedPo = await resequenceProjectPurchaseOrders(actor, targetId).catch(() => false);
    }

    // 10. Remap user assignedProjects/preferredProjectId & remove duplicate legacy project shells (SuperAdmin only)
    let deletedDuplicateProjects = 0;
    if (sourceProjectIds.length > 0 && options?.deleteDuplicateProjects && actor.role === 'SUPER_ADMIN') {
      const cleanupOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      const [usersSnap, invitesSnap, oldSettingsSnaps] = await Promise.all([
        getDocs(collection(db, 'users')).catch(() => null),
        getDocs(collection(db, 'userInvites')).catch(() => null),
        Promise.all(
          sourceProjectIds.map((pid) => getDoc(doc(db, 'projectSettings', pid)).catch(() => null))
        ),
      ]);

      usersSnap?.docs.forEach((uDoc) => {
        const uData = uDoc.data() as { assignedProjects?: string[]; preferredProjectId?: string };
        const assigned = Array.isArray(uData.assignedProjects) ? uData.assignedProjects : [];
        const hasOldAssigned = assigned.some((id) => sourceProjectIdSet.has(id));
        const hasOldPref = Boolean(uData.preferredProjectId && sourceProjectIdSet.has(uData.preferredProjectId));
        if (!hasOldAssigned && !hasOldPref) return;
        const nextAssigned = Array.from(
          new Set(assigned.map((id) => (sourceProjectIdSet.has(id) ? targetId : id)))
        );
        cleanupOps.push((batch) => {
          batch.update(uDoc.ref, {
            assignedProjects: nextAssigned,
            ...(hasOldPref ? { preferredProjectId: targetId } : {}),
            updatedAt: serverTimestamp(),
          });
        });
      });

      invitesSnap?.docs.forEach((iDoc) => {
        const iData = iDoc.data() as { assignedProjects?: string[] };
        const assigned = Array.isArray(iData.assignedProjects) ? iData.assignedProjects : [];
        if (!assigned.some((id) => sourceProjectIdSet.has(id))) return;
        const nextAssigned = Array.from(
          new Set(assigned.map((id) => (sourceProjectIdSet.has(id) ? targetId : id)))
        );
        cleanupOps.push((batch) => {
          batch.update(iDoc.ref, {
            assignedProjects: nextAssigned,
            updatedAt: serverTimestamp(),
          });
        });
      });

      oldSettingsSnaps.forEach((sSnap) => {
        if (sSnap && sSnap.exists()) {
          cleanupOps.push((batch) => {
            batch.delete(sSnap.ref);
          });
        }
      });

      sourceProjectIds.forEach((oldProjId) => {
        cleanupOps.push((batch) => {
          batch.delete(doc(db, 'projects', oldProjId));
        });
        deletedDuplicateProjects += 1;
      });

      await commitOpsInBatches(cleanupOps, 150);
    }

    if (updatedRecords > 0 || deletedDuplicateProjects > 0 || resequencedPo) {
      await logAudit({
        actor,
        action: 'UPDATE',
        moduleName: 'Project Management',
        recordId: targetId,
        txRef: generateTxRef('PRJSYNC'),
        projectId: targetId,
        projectCode: targetCode,
        previousValues: { legacyCodes: legacyCodeList, sourceProjectIds },
        updatedValues: {
          projectId: targetId,
          projectCode: targetCode,
          projectName: targetName,
          updatedRecords,
          mergedBalances,
          deletedDuplicateProjects,
          resequencedPo,
        },
        reason:
          legacyCodeList.length > 0
            ? `Consolidated legacy project records (${legacyCodeList.join(', ')}) into ${targetCode} — ${targetName}`
            : `Synchronized project code/name across ${updatedRecords} linked record(s) for ${targetCode}`,
      }).catch(() => {});
    }

    return { updatedRecords, mergedBalances, deletedDuplicateProjects, resequencedPo };
  })().finally(() => {
    projectSyncInFlight.delete(inflightKey);
  });

  projectSyncInFlight.set(inflightKey, runPromise);
  return runPromise;
}

export async function updateProjectStatus(
  actor: ActorInfo,
  project: Project,
  status: ProjectStatus
): Promise<void> {
  const txRef = generateTxRef('PRJ');
  try {
    await updateDoc(doc(db, 'projects', project.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actor,
      action: 'UPDATE',
      moduleName: 'Project Management',
      recordId: project.id,
      txRef,
      projectId: project.id,
      projectCode: project.projectCode,
      previousValues: { projectCode: project.projectCode, status: project.status },
      updatedValues: { projectCode: project.projectCode, status },
      reason: `Changed project status from ${project.status} to ${status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `projects/${project.id}`);
  }
}

export async function deleteProject(actor: ActorInfo, project: Project, reason: string): Promise<void> {
  try {
    const [poSnap, recSnap, issSnap, balSnap, docSnap] = await Promise.all([
      getDocs(query(collection(db, 'purchaseOrders'), where('projectId', '==', project.id))),
      getDocs(query(collection(db, 'stockReceipts'), where('projectId', '==', project.id))),
      getDocs(query(collection(db, 'stockIssues'), where('projectId', '==', project.id))),
      getDocs(query(collection(db, 'inventoryBalances'), where('projectId', '==', project.id))),
      getDocs(query(collection(db, 'documents'), where('projectId', '==', project.id))),
    ]);

    if (!poSnap.empty || !recSnap.empty || !issSnap.empty || !balSnap.empty || !docSnap.empty) {
      throw new Error(
        `Cannot delete project "${project.projectCode}" while it has linked POs (${poSnap.size}), receipts (${recSnap.size}), issues (${issSnap.size}), stock balances (${balSnap.size}), or documents (${docSnap.size}). Remove linked records first or set status to Inactive.`
      );
    }

    await deleteDoc(doc(db, 'projects', project.id));
    await logAudit({
      actor,
      action: 'DELETE',
      moduleName: 'Project Management',
      recordId: project.id,
      txRef: generateTxRef('PRJDEL'),
      projectId: project.id,
      projectCode: project.projectCode,
      previousValues: {
        projectCode: project.projectCode,
        projectName: project.projectName,
        location: project.location,
        status: project.status,
      },
      updatedValues: {},
      reason: reason || `Deleted empty project ${project.projectCode}`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Cannot delete project')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `projects/${project.id}`);
  }
}

// ============================================================================
// MASTER MATERIAL REGISTER
// ============================================================================

export async function createStockItem(
  actor: ActorInfo,
  input: Omit<StockItem, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const code = input.itemCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
  const cleanDesc = cleanItemDescription(input.itemDescription);
  const id = sanitizeDocId(`itm_${code}`);
  try {
    const existingSnap = await getDocs(query(collection(db, 'stockItems'), where('itemCode', '==', code)));
    if (!existingSnap.empty) {
      throw new Error(`Material Item Code "${code}" already exists in the Master Register.`);
    }
    await setDoc(doc(db, 'stockItems', id), {
      itemCode: truncateStr(code, 50),
      itemDescription: truncateStr(cleanDesc, 300),
      department: truncateStr(input.department.trim(), 80),
      manufacturer: truncateStr(input.manufacturer.trim(), 120),
      relevantSystem: truncateStr(input.relevantSystem.trim(), 120),
      uom: truncateStr(input.uom.trim(), 30),
      defaultReorderLevel: Math.max(0, round2(Number(input.defaultReorderLevel) || 0)),
      ...(input.projectId?.trim() ? { projectId: truncateStr(input.projectId.trim(), 128) } : {}),
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actor,
      action: 'CREATE',
      moduleName: 'Master Material Register',
      recordId: id,
      txRef: generateTxRef('MAT'),
      ...(input.projectId?.trim() ? { projectId: input.projectId.trim() } : {}),
      previousValues: {},
      updatedValues: { itemCode: code, itemDescription: cleanDesc, uom: input.uom },
      reason: 'Registered new material in Master Material Register',
    });
    return id;
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) throw error;
    handleFirestoreError(error, OperationType.CREATE, `stockItems/${id}`);
  }
}

export async function updateStockItem(
  actor: ActorInfo,
  existingItem: StockItem,
  updates: Omit<StockItem, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const code = updates.itemCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
  if (!/^[A-Z0-9_-]{2,50}$/.test(code)) {
    throw new Error('Item Code must be 2–50 characters using letters, numbers, hyphens (-), or underscores (_).');
  }
  const cleanDesc = cleanItemDescription(updates.itemDescription);
  const nextId = sanitizeDocId(`itm_${code}`);
  const codeChanged = code !== existingItem.itemCode;

  try {
    if (codeChanged) {
      const conflictSnap = await getDoc(doc(db, 'stockItems', nextId));
      if (conflictSnap.exists() && conflictSnap.id !== existingItem.id) {
        throw new Error(`Material Item Code "${code}" already exists in the Master Register.`);
      }

      const [poSnap, recSnap, issSnap, retSnap, balSnap, roSnap, docSnap] = await Promise.all([
        getDocs(query(collection(db, 'purchaseOrders'), where('itemCode', '==', existingItem.itemCode))),
        getDocs(query(collection(db, 'stockReceipts'), where('itemCode', '==', existingItem.itemCode))),
        getDocs(query(collection(db, 'stockIssues'), where('itemCode', '==', existingItem.itemCode))),
        getDocs(query(collection(db, 'stockReturns'), where('itemCode', '==', existingItem.itemCode))),
        getDocs(query(collection(db, 'inventoryBalances'), where('itemCode', '==', existingItem.itemCode))),
        getDocs(query(collection(db, 'reorderSettings'), where('itemCode', '==', existingItem.itemCode))),
        getDocs(query(collection(db, 'documents'), where('itemCode', '==', existingItem.itemCode))),
      ]);

      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      ops.push((batch) => {
        batch.set(doc(db, 'stockItems', nextId), {
          itemCode: truncateStr(code, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          department: truncateStr(updates.department.trim(), 80),
          manufacturer: truncateStr(updates.manufacturer.trim(), 120),
          relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
          uom: truncateStr(updates.uom.trim(), 30),
          defaultReorderLevel: Math.max(0, round2(Number(updates.defaultReorderLevel) || 0)),
          ...(existingItem.projectId ? { projectId: existingItem.projectId } : {}),
          createdBy: existingItem.createdBy || actor.uid,
          createdAt: existingItem.createdAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (nextId !== existingItem.id) {
          batch.delete(doc(db, 'stockItems', existingItem.id));
        }
      });

      const sharedMeta = {
        itemCode: truncateStr(code, 50),
        itemDescription: truncateStr(cleanDesc, 300),
        department: truncateStr(updates.department.trim(), 80),
        manufacturer: truncateStr(updates.manufacturer.trim(), 120),
        uom: truncateStr(updates.uom.trim(), 30),
      };

      poSnap.docs.forEach((d) =>
        ops.push((batch) =>
          batch.update(d.ref, {
            ...sharedMeta,
            relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
            updatedAt: serverTimestamp(),
          })
        )
      );
      recSnap.docs.forEach((d) =>
        ops.push((batch) =>
          batch.update(d.ref, {
            ...sharedMeta,
            relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
          })
        )
      );
      issSnap.docs.forEach((d) =>
        ops.push((batch) =>
          batch.update(d.ref, {
            ...sharedMeta,
            updatedAt: serverTimestamp(),
          })
        )
      );
      retSnap.docs.forEach((d) =>
        ops.push((batch) =>
          batch.update(d.ref, {
            itemCode: truncateStr(code, 50),
            itemDescription: truncateStr(cleanDesc, 300),
            uom: truncateStr(updates.uom.trim(), 30),
            updatedAt: serverTimestamp(),
          })
        )
      );
      balSnap.docs.forEach((d) =>
        ops.push((batch) =>
          batch.update(d.ref, {
            ...sharedMeta,
            updatedAt: serverTimestamp(),
          })
        )
      );
      roSnap.docs.forEach((d) =>
        ops.push((batch) =>
          batch.update(d.ref, {
            itemCode: truncateStr(code, 50),
            itemDescription: truncateStr(cleanDesc, 300),
            updatedBy: actor.uid,
            updatedAt: serverTimestamp(),
          })
        )
      );
      docSnap.docs.forEach((d) =>
        ops.push((batch) =>
          batch.update(d.ref, {
            itemCode: truncateStr(code, 50),
            itemDescription: truncateStr(cleanDesc, 300),
          })
        )
      );

      for (let i = 0; i < ops.length; i += 200) {
        const batch = writeBatch(db);
        for (const fn of ops.slice(i, i + 200)) fn(batch);
        await batch.commit();
      }
    } else {
      await updateDoc(doc(db, 'stockItems', existingItem.id), {
        itemCode: truncateStr(code, 50),
        itemDescription: truncateStr(cleanDesc, 300),
        department: truncateStr(updates.department.trim(), 80),
        manufacturer: truncateStr(updates.manufacturer.trim(), 120),
        relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
        uom: truncateStr(updates.uom.trim(), 30),
        defaultReorderLevel: Math.max(0, round2(Number(updates.defaultReorderLevel) || 0)),
        ...(!existingItem.createdBy ? { createdBy: actor.uid } : {}),
        ...(!existingItem.createdAt ? { createdAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });
    }

    await logAudit({
      actor,
      action: 'UPDATE',
      moduleName: 'Master Material Register',
      recordId: nextId,
      txRef: generateTxRef('MAT'),
      previousValues: {
        itemCode: existingItem.itemCode,
        itemDescription: existingItem.itemDescription,
        defaultReorderLevel: existingItem.defaultReorderLevel,
      },
      updatedValues: {
        itemCode: code,
        itemDescription: cleanDesc,
        defaultReorderLevel: updates.defaultReorderLevel,
      },
      reason: codeChanged
        ? `Renamed master material ${existingItem.itemCode} -> ${code} and synced linked records`
        : 'Updated master material definition',
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('already exists') || error.message.includes('must be'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `stockItems/${existingItem.id}`);
  }
}

export async function deleteStockItem(actor: ActorInfo, item: StockItem, reason: string): Promise<void> {
  try {
    const [poSnap, balSnap] = await Promise.all([
      getDocs(query(collection(db, 'purchaseOrders'), where('itemCode', '==', item.itemCode))),
      getDocs(query(collection(db, 'inventoryBalances'), where('itemCode', '==', item.itemCode))),
    ]);
    const activeBal = balSnap.docs.some((d) => Number((d.data() as InventoryBalance).balanceQty) > 0);
    if (!poSnap.empty || activeBal) {
      throw new Error(
        `Cannot delete material "${item.itemCode}" because it is referenced by ${poSnap.size} PO line(s) or active stock balances.`
      );
    }
    await deleteDoc(doc(db, 'stockItems', item.id));
    await logAudit({
      actor,
      action: 'DELETE',
      moduleName: 'Master Material Register',
      recordId: item.id,
      txRef: generateTxRef('MATDEL'),
      previousValues: {
        itemCode: item.itemCode,
        itemDescription: item.itemDescription,
        department: item.department,
        uom: item.uom,
      },
      updatedValues: {},
      reason: reason || `Removed master material ${item.itemCode}`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Cannot delete material')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `stockItems/${item.id}`);
  }
}

// ============================================================================
// STOCK UPDATE MODULE (PURCHASE ORDER + CONFIRMED STOCK IN RECEIPTS)
// ============================================================================

export interface CreatePurchaseOrderInput {
  serialNo?: number;
  reservationLeaseId?: string;
  localMaxSerial?: number;
  projectId: string;
  projectCode: string;
  itemCode: string;
  itemDescription: string;
  department: string;
  manufacturer: string;
  relevantSystem: string;
  msrNo: string;
  poDate: string;
  poNumber: string;
  supplierName: string;
  uom: string;
  unitPrice: number;
  poOrderQty: number;
  vatRate: number;
  initialStockInQty: number;
  dnNumber?: string;
  receivedDate?: string;
  expiryDate?: string;
  remarks?: string;
  confirmReceiptNow: boolean;
  allowOverReceive?: boolean;
}

function getPoCounterDocId(projectId?: string): string {
  const cleanProj = (projectId || '').trim();
  return cleanProj ? sanitizeDocId(`poSerial_${cleanProj}`) : 'poSerial';
}

function getPoSerialRegistryDocId(projectId: string, serialNo: number): string {
  return sanitizeDocId(`${projectId}_po_${serialNo}`);
}

async function fetchActiveProjectPoSerialMap(
  projectId: string,
  fallbackLocalSerials: number[] = []
): Promise<Map<number, string>> {
  const activeMap = new Map<number, string>();
  if (!projectId) return activeMap;
  try {
    const q = query(collection(db, 'purchaseOrders'), where('projectId', '==', projectId));
    const snap = await getDocsFromServer(q).catch(() => getDocs(q));
    snap.forEach((d) => {
      const s = Number((d.data() as { serialNo?: unknown }).serialNo);
      if (Number.isInteger(s) && s >= 1) {
        activeMap.set(s, d.id);
      }
    });
    return activeMap;
  } catch {
    for (const s of fallbackLocalSerials) {
      if (Number.isInteger(s) && s >= 1 && !activeMap.has(s)) {
        activeMap.set(s, '');
      }
    }
    return activeMap;
  }
}

const resequenceInFlight = new Map<string, Promise<boolean>>();

export async function resequenceProjectPurchaseOrders(
  actor: ActorInfo,
  projectId: string,
  extraStaleSerials: number[] = []
): Promise<boolean> {
  const cleanProj = (projectId || '').trim();
  if (!cleanProj) return false;

  const existingPromise = resequenceInFlight.get(cleanProj);
  if (existingPromise) {
    return existingPromise;
  }

  const runPromise = (async () => {
    const q = query(collection(db, 'purchaseOrders'), where('projectId', '==', cleanProj));
    const snap = await getDocsFromServer(q).catch(() => getDocs(q));

    const items = snap.docs.map((d) => {
      const data = d.data() as { serialNo?: unknown; createdAt?: { toMillis?: () => number } };
      return {
        id: d.id,
        serialNo: Number(data.serialNo) || 0,
        createdAtMs: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : 0,
      };
    });

    const plan = computePoResequencePlan(items, extraStaleSerials);
    const counterRef = doc(db, 'counters', getPoCounterDocId(cleanProj));

    if (plan.changed.length === 0) {
      // Keep counter lastIssuedSerial synchronized to totalCount if stale
      try {
        await runTransaction(db, async (tx) => {
          const counterSnap = await tx.get(counterRef);
          const data = counterSnap.exists() ? (counterSnap.data() as Record<string, unknown>) : null;
          const prevLast = Math.max(0, Math.floor(Number(data?.lastIssuedSerial) || 0));
          if (counterSnap.exists() && prevLast === plan.totalCount) return;
          const prunedLeases = prunePoSerialLeases(normalizeLeasesMap(data?.leases), Date.now());
          tx.set(counterRef, {
            lastIssuedSerial: plan.totalCount,
            leases: prunedLeases,
            updatedBy: actor.uid,
            updatedAt: serverTimestamp(),
          });
        });
      } catch {
        // Non-blocking counter sync
      }
      return false;
    }

    // Step 1: Update Purchase Order serialNo fields in batches (400 docs/batch)
    for (let i = 0; i < plan.changed.length; i += 400) {
      const chunk = plan.changed.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        batch.update(doc(db, 'purchaseOrders', entry.id), {
          serialNo: entry.newSerialNo,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    // Step 2: Sync poSerialRegistry for changed assignments and delete stale > N entries (chunks of 3 ops)
    type RegistryOp =
      | { kind: 'set'; serialNo: number; poLineId: string }
      | { kind: 'delete'; serialNo: number };
    const registryOps: RegistryOp[] = plan.changed.map((entry) => ({
      kind: 'set',
      serialNo: entry.newSerialNo,
      poLineId: entry.id,
    }));

    if (plan.staleOldSerials.length > 0) {
      const staleChecks = await Promise.all(
        plan.staleOldSerials.map(async (s) => {
          const regRef = doc(db, 'poSerialRegistry', getPoSerialRegistryDocId(cleanProj, s));
          const regSnap = await getDoc(regRef).catch(() => null);
          return regSnap && regSnap.exists() ? s : null;
        })
      );
      for (const s of staleChecks) {
        if (s !== null) {
          registryOps.push({ kind: 'delete', serialNo: s });
        }
      }
    }

    for (let i = 0; i < registryOps.length; i += 3) {
      const chunk = registryOps.slice(i, i + 3);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const regRef = doc(db, 'poSerialRegistry', getPoSerialRegistryDocId(cleanProj, op.serialNo));
        if (op.kind === 'set') {
          batch.set(regRef, {
            serialNo: op.serialNo,
            poLineId: op.poLineId,
            projectId: cleanProj,
            createdBy: actor.uid,
            createdAt: serverTimestamp(),
          });
        } else {
          batch.delete(regRef);
        }
      }
      await batch.commit().catch(() => {
        // Non-blocking best-effort registry sync if any legacy entry cannot be deleted
      });
    }

    // Step 3: Update counter lastIssuedSerial to totalCount while preserving active leases
    try {
      await runTransaction(db, async (tx) => {
        const counterSnap = await tx.get(counterRef);
        const data = counterSnap.exists() ? (counterSnap.data() as Record<string, unknown>) : null;
        const prunedLeases = prunePoSerialLeases(normalizeLeasesMap(data?.leases), Date.now());
        tx.set(counterRef, {
          lastIssuedSerial: plan.totalCount,
          leases: prunedLeases,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      });
    } catch {
      // Non-blocking counter sync
    }

    return true;
  })().finally(() => {
    resequenceInFlight.delete(cleanProj);
  });

  resequenceInFlight.set(cleanProj, runPromise);
  return runPromise;
}

export async function reserveNextPoSerial(
  _actor: ActorInfo,
  projectId: string,
  localActiveSerials: number[] = [],
  _options?: { canResequence?: boolean }
): Promise<PoSerialReservation> {
  // Compute next PO Serial No. directly from synced active PO serials (+ 1 optional counter read)
  // without full-collection reads or extra counter writes on modal open, preventing quota burn
  // and supporting unlimited serial numbers (1 to 5000+ and beyond).
  const leaseId = makeDocId('lease');
  const activeMax = getMaxActivePoSerial(localActiveSerials);
  let counterLast = 0;

  if (projectId) {
    try {
      const counterSnap = await getDoc(doc(db, 'counters', getPoCounterDocId(projectId)));
      if (counterSnap.exists()) {
        const data = counterSnap.data() as Record<string, unknown>;
        counterLast = Math.max(0, Math.floor(Number(data.lastIssuedSerial) || 0));
      }
    } catch {
      // Non-blocking: fall back to live synced PO list
    }
  }

  const activeSet = new Set<number>();
  for (const raw of localActiveSerials) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1) activeSet.add(n);
  }
  let candidate = Math.max(activeMax, counterLast) + 1;
  while (activeSet.has(candidate)) {
    candidate += 1;
  }

  return { serialNo: candidate, leaseId };
}

export async function releasePoSerialReservation(
  actor: ActorInfo,
  leaseId: string,
  projectId?: string
): Promise<void> {
  if (!leaseId) return;
  const counterRef = doc(db, 'counters', getPoCounterDocId(projectId));
  const nowMs = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      if (!counterSnap.exists()) return;
      const data = counterSnap.data() as Record<string, unknown>;
      const existingLeases = normalizeLeasesMap(data.leases);
      if (!existingLeases[leaseId]) return;

      const pruned = prunePoSerialLeases(existingLeases, nowMs, leaseId);
      tx.set(counterRef, {
        lastIssuedSerial: Math.max(0, Math.floor(Number(data.lastIssuedSerial) || 0)),
        leases: pruned,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    });
  } catch {
    // Non-blocking best-effort release of reservation lease
  }
}

export async function createPurchaseOrderAndOptionalReceipt(
  actor: ActorInfo,
  input: CreatePurchaseOrderInput,
  nextReceiptSerial: number
): Promise<{ poLineId: string; receiptId?: string; assignedSerialNo: number }> {
  if (!input.projectId?.trim()) {
    throw new Error('Project selection is required.');
  }
  if (input.serialNo !== undefined && parsePositivePoSerial(input.serialNo) === null) {
    throw new Error('PO Serial No. must be a positive whole integer (1, 2, 3...).');
  }

  const poLineId = makeDocId('po');
  const receiptId = makeDocId('rec');
  const txRef = generateTxRef('POIN');
  const poNumberClean = input.poNumber.trim();
  const itemCodeClean = input.itemCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
  const cleanDesc = cleanItemDescription(input.itemDescription);
  const unitPrice = round2(Math.max(0, input.unitPrice));
  const poOrderQty = round2(input.poOrderQty);
  const vatRate = round2(input.vatRate);
  const totalAmount = round2(unitPrice * poOrderQty);
  const vatAmount = round2(totalAmount * (vatRate / 100));
  const grandTotalAmount = round2(totalAmount + vatAmount);

  const stockInQty = input.confirmReceiptNow ? round2(Math.max(0, input.initialStockInQty)) : 0;
  if (input.confirmReceiptNow && stockInQty <= 0) {
    throw new Error('Stock IN quantity must be greater than zero when confirming receipt.');
  }
  if (input.confirmReceiptNow && !input.dnNumber?.trim()) {
    throw new Error('Delivery Note (DN) Number is required when confirming material receipt.');
  }
  if (input.confirmReceiptNow && !input.receivedDate?.trim()) {
    throw new Error('Received Date is required when confirming material receipt.');
  }
  if (stockInQty > poOrderQty && !input.allowOverReceive) {
    throw new Error('Cannot receive more than PO Order Quantity without authorized override.');
  }

  const remainingPoQty = round2(poOrderQty - stockInQty);
  const poStatus: POStatus =
    stockInQty <= 0 ? 'Pending' : remainingPoQty <= 0 ? 'Fully Received' : 'Partially Received';

  const balanceId = makeBalanceId(input.projectId, itemCodeClean, poNumberClean, unitPrice);
  const counterId = getPoCounterDocId(input.projectId);
  const counterRef = doc(db, 'counters', counterId);
  const hasExplicitRequest =
    input.serialNo !== undefined && input.serialNo !== null && String(input.serialNo).trim() !== '';

  try {
    const assignedSerialNo = await runTransaction(db, async (tx) => {
      const nowMs = Date.now();
      const poRef = doc(db, 'purchaseOrders', poLineId);
      const balRef = doc(db, 'inventoryBalances', balanceId);

      // Phase 1 (O(1) Reads): counter + optional balance + targeted poSerialRegistry slot(s)
      const [counterSnap, balSnap] = await Promise.all([
        tx.get(counterRef),
        stockInQty > 0 ? tx.get(balRef) : Promise.resolve(null),
      ]);

      const counterData = counterSnap.exists() ? (counterSnap.data() as Record<string, unknown>) : null;
      const counterLast = Math.max(0, Math.floor(Number(counterData?.lastIssuedSerial) || 0));
      const localMaxHint = Math.max(0, Math.floor(Number(input.localMaxSerial) || 0));
      const baseMax = Math.max(counterLast, localMaxHint);
      const otherActiveLeases = prunePoSerialLeases(
        normalizeLeasesMap(counterData?.leases),
        nowMs,
        input.reservationLeaseId
      );

      const activeSetHint = new Set<number>();
      if (!hasExplicitRequest && baseMax > 0) {
        activeSetHint.add(baseMax);
      }

      const candidates = hasExplicitRequest
        ? [parsePositivePoSerial(input.serialNo)!]
        : computeCommitCandidates({
            requestedSerial: undefined,
            reservationLeaseId: input.reservationLeaseId,
            activeSerials: activeSetHint,
            otherActiveLeases,
          });

      const registrySnaps = await Promise.all(
        candidates.map((n) => tx.get(doc(db, 'poSerialRegistry', getPoSerialRegistryDocId(input.projectId, n))))
      );

      const claimedSet = new Set<number>();
      const regPoChecks = await Promise.all(
        registrySnaps.map((snap, idx) => {
          if (!snap.exists()) return Promise.resolve(false);
          const reg = snap.data() as { poLineId?: string };
          if (!reg.poLineId || reg.poLineId === poLineId) return Promise.resolve(false);
          return tx
            .get(doc(db, 'purchaseOrders', reg.poLineId))
            .then(
              (poSnap) =>
                poSnap.exists() &&
                Number((poSnap.data() as { serialNo?: unknown }).serialNo) === candidates[idx]
            );
        })
      );

      regPoChecks.forEach((stillExists, idx) => {
        if (stillExists) {
          claimedSet.add(candidates[idx]);
        }
      });

      if (hasExplicitRequest) {
        const reqNum = candidates[0];
        if (claimedSet.has(reqNum)) {
          throw new Error(
            `PO Serial No. ${reqNum} is already assigned to an active Purchase Order in this project. Choose an unused number.`
          );
        }
      }

      const chosenSerial = hasExplicitRequest
        ? candidates[0]
        : pickFirstUnclaimedCandidate(candidates, claimedSet);
      const nextLastIssued = Math.max(baseMax, chosenSerial);

      // Phase 2 (Writes): PO line, project-scoped serial registry entry, counter state, optional GRN/balance, audit
      const poPayload: Record<string, unknown> = {
        serialNo: chosenSerial,
        projectId: input.projectId,
        projectCode: truncateStr(input.projectCode, 40),
        itemCode: truncateStr(itemCodeClean, 50),
        itemDescription: truncateStr(cleanDesc, 300),
        department: truncateStr(input.department.trim(), 80),
        manufacturer: truncateStr(input.manufacturer.trim(), 120),
        relevantSystem: truncateStr(input.relevantSystem.trim(), 120),
        msrNo: truncateStr(input.msrNo.trim(), 60),
        poDate: truncateStr(input.poDate, 25),
        poNumber: truncateStr(poNumberClean, 60),
        supplierName: truncateStr(input.supplierName.trim(), 160),
        uom: truncateStr(input.uom.trim(), 30),
        unitPrice,
        poOrderQty,
        totalReceivedQty: stockInQty,
        remainingPoQty,
        totalAmount,
        vatRate,
        vatAmount,
        grandTotalAmount,
        poStatus,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (input.dnNumber?.trim()) poPayload.lastDnNumber = truncateStr(input.dnNumber.trim(), 60);
      if (input.receivedDate?.trim()) poPayload.lastReceivedDate = truncateStr(input.receivedDate.trim(), 25);
      if (input.expiryDate?.trim()) poPayload.expiryDate = truncateStr(input.expiryDate.trim(), 25);
      if (input.remarks?.trim()) poPayload.remarks = truncateStr(input.remarks.trim(), 500);

      tx.set(poRef, poPayload);

      tx.set(doc(db, 'poSerialRegistry', getPoSerialRegistryDocId(input.projectId, chosenSerial)), {
        serialNo: chosenSerial,
        poLineId,
        projectId: input.projectId,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      tx.set(counterRef, {
        lastIssuedSerial: nextLastIssued,
        leases: otherActiveLeases,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });

      if (stockInQty > 0) {
        const recRef = doc(db, 'stockReceipts', receiptId);
        const recPayload: Record<string, unknown> = {
          serialNo: nextReceiptSerial,
          txRef,
          poLineId,
          balanceId,
          projectId: input.projectId,
          projectCode: truncateStr(input.projectCode, 40),
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          department: truncateStr(input.department.trim(), 80),
          manufacturer: truncateStr(input.manufacturer.trim(), 120),
          relevantSystem: truncateStr(input.relevantSystem.trim(), 120),
          msrNo: truncateStr(input.msrNo.trim(), 60),
          poDate: truncateStr(input.poDate, 25),
          poNumber: truncateStr(poNumberClean, 60),
          dnNumber: truncateStr(input.dnNumber!.trim(), 60),
          receivedDate: truncateStr(input.receivedDate!.trim(), 25),
          supplierName: truncateStr(input.supplierName.trim(), 160),
          uom: truncateStr(input.uom.trim(), 30),
          unitPrice,
          poOrderQty,
          stockInQty,
          remainingPoQtyAfter: remainingPoQty,
          totalAmount,
          vatRate,
          vatAmount,
          grandTotalAmount,
          poStatusAfter: poStatus,
          receivedBy: actor.uid,
          receivedByName: truncateStr(actor.displayName || actor.email, 120),
          createdAt: serverTimestamp(),
        };
        if (input.expiryDate?.trim()) recPayload.expiryDate = truncateStr(input.expiryDate.trim(), 25);
        if (input.remarks?.trim()) recPayload.remarks = truncateStr(input.remarks.trim(), 500);
        tx.set(recRef, recPayload);

        if (balSnap && balSnap.exists()) {
          const prev = balSnap.data() as InventoryBalance;
          const newStockIn = round2(prev.stockInTotalQty + stockInQty);
          const newBal = round2(newStockIn - prev.netStockOutQty);
          tx.update(balRef, {
            stockInTotalQty: newStockIn,
            balanceQty: Math.max(0, newBal),
            inventoryValue: round2(Math.max(0, newBal) * unitPrice),
            expiryDate: input.expiryDate?.trim() || prev.expiryDate || '',
            updatedAt: serverTimestamp(),
          });
        } else {
          const balPayload: Record<string, unknown> = {
            projectId: input.projectId,
            projectCode: truncateStr(input.projectCode, 40),
            itemCode: truncateStr(itemCodeClean, 50),
            itemDescription: truncateStr(cleanDesc, 300),
            department: truncateStr(input.department.trim(), 80),
            manufacturer: truncateStr(input.manufacturer.trim(), 120),
            supplierName: truncateStr(input.supplierName.trim(), 160),
            poNumber: truncateStr(poNumberClean, 60),
            uom: truncateStr(input.uom.trim(), 30),
            unitPrice,
            stockInTotalQty: stockInQty,
            grossStockOutQty: 0,
            acceptedReturnQty: 0,
            netStockOutQty: 0,
            balanceQty: stockInQty,
            inventoryValue: round2(stockInQty * unitPrice),
            updatedAt: serverTimestamp(),
          };
          if (input.expiryDate?.trim()) balPayload.expiryDate = truncateStr(input.expiryDate.trim(), 25);
          tx.set(balRef, balPayload);
        }
      }

      const auditRef = doc(db, 'auditLogs', makeDocId('aud'));
      tx.set(auditRef, {
        ...actorAuditFields(actor),
        action: stockInQty > 0 ? 'STOCK IN' : 'CREATE',
        moduleName: 'Stock Update',
        recordId: poLineId,
        txRef,
        projectId: input.projectId,
        projectCode: truncateStr(input.projectCode, 40),
        previousValues: '{}',
        updatedValues: truncateStr(
          JSON.stringify({
            serialNo: chosenSerial,
            projectCode: input.projectCode,
            poNumber: poNumberClean,
            itemCode: itemCodeClean,
            poOrderQty,
            stockInQty,
            poStatus,
            dnNumber: input.dnNumber || '',
          }),
          3900
        ),
        reason:
          stockInQty > 0
            ? `Created PO (Serial #${chosenSerial}) and confirmed initial Stock IN receipt`
            : `Created Purchase Order (Serial #${chosenSerial}, Pending receipt)`,
        timestamp: serverTimestamp(),
      });

      return chosenSerial;
    });

    return { poLineId, receiptId: stockInQty > 0 ? receiptId : undefined, assignedSerialNo };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Cannot receive') ||
        error.message.includes('required') ||
        error.message.includes('PO Serial No.') ||
        error.message.includes('already assigned') ||
        error.message.includes('already exists') ||
        error.message.includes('reserved by another'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `purchaseOrders/${poLineId}`);
  }
}

export async function receiveMaterialAgainstPO(params: {
  actor: ActorInfo;
  poLineId: string;
  dnNumber: string;
  receivedDate: string;
  stockInQty: number;
  expiryDate?: string;
  remarks?: string;
  nextReceiptSerial: number;
  allowOverReceive?: boolean;
}): Promise<string> {
  const { actor, poLineId, dnNumber, receivedDate, stockInQty, expiryDate, remarks, nextReceiptSerial, allowOverReceive } = params;
  const qty = round2(stockInQty);
  if (qty <= 0) throw new Error('Stock IN quantity must be greater than zero.');
  if (!dnNumber.trim()) throw new Error('DN Number is required.');
  if (!receivedDate.trim()) throw new Error('Received Date is required.');

  const receiptId = makeDocId('rec');
  const txRef = generateTxRef('GRN');
  let activePath = `purchaseOrders/${poLineId}`;

  try {
    // Duplicate DN check for the same PO
    const dupSnap = await getDocs(
      query(collection(db, 'stockReceipts'), where('poLineId', '==', poLineId), where('dnNumber', '==', dnNumber.trim()))
    );
    if (!dupSnap.empty) {
      throw new Error(`Duplicate Delivery Note "${dnNumber.trim()}" already recorded for this Purchase Order.`);
    }

    await runTransaction(db, async (tx) => {
      const poRef = doc(db, 'purchaseOrders', poLineId);
      activePath = `purchaseOrders/${poLineId}`;
      const poSnap = await tx.get(poRef);
      if (!poSnap.exists()) throw new Error('Purchase Order record not found.');
      const po = poSnap.data() as PurchaseOrderLine;

      const remainingBefore = round2(po.poOrderQty - po.totalReceivedQty);
      if (qty > remainingBefore && !allowOverReceive) {
        throw new Error(`Receipt quantity (${qty}) exceeds remaining PO quantity (${remainingBefore}).`);
      }

      const newTotalReceived = round2(po.totalReceivedQty + qty);
      const newRemaining = round2(po.poOrderQty - newTotalReceived);
      const newStatus: POStatus =
        newTotalReceived <= 0 ? 'Pending' : newRemaining <= 0 ? 'Fully Received' : 'Partially Received';

      const balanceId = makeBalanceId(po.projectId, po.itemCode, po.poNumber, po.unitPrice);
      const balRef = doc(db, 'inventoryBalances', balanceId);
      activePath = `inventoryBalances/${balanceId}`;
      const balSnap = await tx.get(balRef);

      activePath = `purchaseOrders/${poLineId}`;
      tx.update(poRef, {
        totalReceivedQty: newTotalReceived,
        remainingPoQty: newRemaining,
        poStatus: newStatus,
        lastDnNumber: truncateStr(dnNumber.trim(), 60),
        lastReceivedDate: truncateStr(receivedDate.trim(), 25),
        expiryDate: expiryDate?.trim() || po.expiryDate || '',
        remarks: remarks?.trim() || po.remarks || '',
        updatedAt: serverTimestamp(),
      });

      const recPayload: Record<string, unknown> = {
        serialNo: nextReceiptSerial,
        txRef,
        poLineId,
        balanceId,
        projectId: po.projectId,
        projectCode: po.projectCode,
        itemCode: po.itemCode,
        itemDescription: cleanItemDescription(po.itemDescription),
        department: po.department,
        manufacturer: po.manufacturer,
        relevantSystem: po.relevantSystem,
        msrNo: po.msrNo,
        poDate: po.poDate,
        poNumber: po.poNumber,
        dnNumber: truncateStr(dnNumber.trim(), 60),
        receivedDate: truncateStr(receivedDate.trim(), 25),
        supplierName: po.supplierName,
        uom: po.uom,
        unitPrice: po.unitPrice,
        poOrderQty: po.poOrderQty,
        stockInQty: qty,
        remainingPoQtyAfter: newRemaining,
        totalAmount: po.totalAmount,
        vatRate: po.vatRate,
        vatAmount: po.vatAmount,
        grandTotalAmount: po.grandTotalAmount,
        poStatusAfter: newStatus,
        receivedBy: actor.uid,
        receivedByName: truncateStr(actor.displayName || actor.email, 120),
        createdAt: serverTimestamp(),
      };
      if (expiryDate?.trim() || po.expiryDate) {
        recPayload.expiryDate = truncateStr((expiryDate?.trim() || po.expiryDate || ''), 25);
      }
      if (remarks?.trim()) {
        recPayload.remarks = truncateStr(remarks.trim(), 500);
      }
      activePath = `stockReceipts/${receiptId}`;
      tx.set(doc(db, 'stockReceipts', receiptId), recPayload);

      activePath = `inventoryBalances/${balanceId}`;
      if (balSnap.exists()) {
        const bal = balSnap.data() as InventoryBalance;
        const newStockIn = round2(bal.stockInTotalQty + qty);
        const newBal = round2(newStockIn - bal.netStockOutQty);
        tx.update(balRef, {
          stockInTotalQty: newStockIn,
          balanceQty: Math.max(0, newBal),
          inventoryValue: round2(Math.max(0, newBal) * po.unitPrice),
          expiryDate: expiryDate?.trim() || bal.expiryDate || '',
          updatedAt: serverTimestamp(),
        });
      } else {
        const balPayload: Record<string, unknown> = {
          projectId: po.projectId,
          projectCode: po.projectCode,
          itemCode: po.itemCode,
          itemDescription: cleanItemDescription(po.itemDescription),
          department: po.department,
          manufacturer: po.manufacturer,
          supplierName: po.supplierName,
          poNumber: po.poNumber,
          uom: po.uom,
          unitPrice: po.unitPrice,
          stockInTotalQty: qty,
          grossStockOutQty: 0,
          acceptedReturnQty: 0,
          netStockOutQty: 0,
          balanceQty: qty,
          inventoryValue: round2(qty * po.unitPrice),
          updatedAt: serverTimestamp(),
        };
        if (expiryDate?.trim() || po.expiryDate) {
          balPayload.expiryDate = truncateStr((expiryDate?.trim() || po.expiryDate || ''), 25);
        }
        tx.set(balRef, balPayload);
      }

      activePath = 'auditLogs';
      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'STOCK IN',
        moduleName: 'Stock Update',
        recordId: receiptId,
        txRef,
        projectId: po.projectId,
        projectCode: po.projectCode,
        previousValues: truncateStr(JSON.stringify({ totalReceivedQty: po.totalReceivedQty, remainingPoQty: po.remainingPoQty, poStatus: po.poStatus }), 3900),
        updatedValues: truncateStr(JSON.stringify({ projectCode: po.projectCode, dnNumber: dnNumber.trim(), stockInQty: qty, totalReceivedQty: newTotalReceived, poStatus: newStatus }), 3900),
        reason: allowOverReceive && qty > remainingBefore ? 'Confirmed material receipt with authorized over-receive override' : 'Confirmed material delivery against Purchase Order',
        timestamp: serverTimestamp(),
      });
    });

    return receiptId;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('exceeds') || error.message.includes('Duplicate') || error.message.includes('required'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, activePath);
  }
}

export interface UpdatePurchaseOrderLineInput {
  projectId?: string;
  projectCode?: string;
  serialNo?: number;
  msrNo: string;
  dnNumber?: string;
  receivedDate?: string;
  poDate: string;
  poNumber: string;
  supplierName: string;
  itemCode: string;
  itemDescription: string;
  department: string;
  manufacturer: string;
  relevantSystem: string;
  uom: string;
  unitPrice: number;
  poOrderQty: number;
  stockInQty: number;
  vatRate: number;
  totalAmount?: number;
  vatAmount?: number;
  grandTotalAmount?: number;
  expiryDate?: string;
  remarks?: string;
  nextReceiptSerial?: number;
  reason: string;
}

export async function updatePurchaseOrderLine(
  actor: ActorInfo,
  existingPo: PurchaseOrderLine,
  updates: UpdatePurchaseOrderLineInput
): Promise<void> {
  const targetProjectId = updates.projectId?.trim() || existingPo.projectId;
  const targetProjectCode = truncateStr(
    (updates.projectCode?.trim() || existingPo.projectCode).toUpperCase().replace(/[^A-Z0-9_-]/g, '-'),
    40
  );
  if (!targetProjectId || !targetProjectCode) {
    throw new Error('Project selection is required.');
  }

  let requestedSerial = Number(existingPo.serialNo) || 1;
  if (updates.serialNo !== undefined) {
    const parsedSerial = parsePositivePoSerial(updates.serialNo);
    if (parsedSerial === null) {
      throw new Error('PO Serial No. must be a positive whole integer (1, 2, 3...).');
    }
    requestedSerial = parsedSerial;
  }

  const itemCodeClean = updates.itemCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
  if (!/^[A-Z0-9_-]{2,50}$/.test(itemCodeClean)) {
    throw new Error('Item Code must be 2–50 characters using letters, numbers, hyphens (-), or underscores (_).');
  }
  const cleanDesc = cleanItemDescription(updates.itemDescription);
  if (cleanDesc.length < 2) {
    throw new Error('Item Description must be at least 2 characters.');
  }
  const poNumberClean = updates.poNumber.trim();
  if (!poNumberClean) throw new Error('Purchase Order Number is required.');
  if (!updates.poDate.trim() || updates.poDate.trim().length < 8) {
    throw new Error('Valid Purchase Order Date is required.');
  }
  if (!updates.msrNo.trim()) throw new Error('MSR Number is required.');
  if (!updates.supplierName.trim()) throw new Error('Supplier Name is required.');
  if (!updates.department.trim()) throw new Error('Department is required.');
  if (!updates.manufacturer.trim()) throw new Error('Manufacturer is required.');
  if (!updates.relevantSystem.trim()) throw new Error('Materials Relevant System is required.');
  if (!updates.uom.trim()) throw new Error('UOM is required.');

  const unitPrice = round2(Math.max(0, Number(updates.unitPrice) || 0));
  const poOrderQty = round2(Number(updates.poOrderQty) || 0);
  if (poOrderQty <= 0) {
    throw new Error('PO Order Quantity must be greater than zero.');
  }

  const stockInQty = round2(Math.max(0, Number(updates.stockInQty) || 0));
  if (!Number.isFinite(stockInQty) || stockInQty < 0) {
    throw new Error('Stock IN Quantity must be zero or greater.');
  }

  const vatRate = round2(Math.min(100, Math.max(0, Number(updates.vatRate) || 0)));
  const totalAmount =
    updates.totalAmount !== undefined && Number.isFinite(updates.totalAmount)
      ? round2(Math.max(0, updates.totalAmount))
      : round2(unitPrice * poOrderQty);
  const vatAmount =
    updates.vatAmount !== undefined && Number.isFinite(updates.vatAmount)
      ? round2(Math.max(0, updates.vatAmount))
      : round2(totalAmount * (vatRate / 100));
  const grandTotalAmount =
    updates.grandTotalAmount !== undefined && Number.isFinite(updates.grandTotalAmount)
      ? round2(Math.max(0, updates.grandTotalAmount))
      : round2(totalAmount + vatAmount);

  const remainingPoQty = round2(poOrderQty - stockInQty);
  const poStatus: POStatus =
    stockInQty <= 0 ? 'Pending' : remainingPoQty <= 0 ? 'Fully Received' : 'Partially Received';

  const dnTrim = updates.dnNumber?.trim() || '';
  const recDateTrim = updates.receivedDate?.trim() || '';
  if (stockInQty > 0 && existingPo.totalReceivedQty <= 0 && (!dnTrim || !recDateTrim)) {
    throw new Error('DN Number and Received Date are required when setting a Stock IN Quantity above 0.');
  }

  const txRef = generateTxRef('POED');
  let activePath = `purchaseOrders/${existingPo.id}`;
  const isProjectChanged = targetProjectId !== existingPo.projectId;
  const isSerialChanged = requestedSerial !== Number(existingPo.serialNo);

  try {
    if (isProjectChanged || isSerialChanged) {
      // O(1) targeted check against poSerialRegistry instead of scanning every PO in the project
      const targetRegSnap = await getDoc(
        doc(db, 'poSerialRegistry', getPoSerialRegistryDocId(targetProjectId, requestedSerial))
      ).catch(() => null);
      if (targetRegSnap && targetRegSnap.exists()) {
        const regPoId = (targetRegSnap.data() as { poLineId?: string }).poLineId;
        if (regPoId && regPoId !== existingPo.id) {
          const holderSnap = await getDoc(doc(db, 'purchaseOrders', regPoId)).catch(() => null);
          if (
            holderSnap &&
            holderSnap.exists() &&
            Number((holderSnap.data() as { serialNo?: unknown }).serialNo) === requestedSerial &&
            (holderSnap.data() as { projectId?: string }).projectId === targetProjectId
          ) {
            throw new Error(
              `PO Serial No. ${requestedSerial} is already assigned to another active Purchase Order in ${targetProjectCode}.`
            );
          }
        }
      }
    }

    // Query linked records before opening atomic transaction
    const [receiptsSnap, balancesSnap, docsSnap] = await Promise.all([
      getDocs(query(collection(db, 'stockReceipts'), where('poLineId', '==', existingPo.id))),
      getDocs(query(collection(db, 'inventoryBalances'), where('projectId', '==', existingPo.projectId))),
      getDocs(query(collection(db, 'documents'), where('projectId', '==', existingPo.projectId))),
    ]);

    const receipts = receiptsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StockReceipt, 'id'>) }))
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));

    const fallbackBalId = makeBalanceId(
      existingPo.projectId,
      existingPo.itemCode,
      existingPo.poNumber,
      existingPo.unitPrice
    );
    const matchingBalIds = new Set<string>();
    for (const r of receipts) {
      if (r.balanceId) matchingBalIds.add(r.balanceId);
    }
    balancesSnap.forEach((bDoc) => {
      const b = bDoc.data() as InventoryBalance;
      if (
        bDoc.id === fallbackBalId ||
        (b.poNumber === existingPo.poNumber && b.itemCode === existingPo.itemCode)
      ) {
        matchingBalIds.add(bDoc.id);
      }
    });
    if (matchingBalIds.size === 0 && stockInQty > 0) {
      matchingBalIds.add(
        makeBalanceId(targetProjectId, itemCodeClean, poNumberClean, unitPrice)
      );
    }
    const primaryBalanceId = Array.from(matchingBalIds)[0] || fallbackBalId;
    const targetBalanceId = isProjectChanged
      ? makeBalanceId(targetProjectId, itemCodeClean, poNumberClean, unitPrice)
      : primaryBalanceId;

    const [issuesSnap, returnsSnap] = await Promise.all([
      getDocs(query(collection(db, 'stockIssues'), where('balanceId', '==', primaryBalanceId))),
      getDocs(query(collection(db, 'stockReturns'), where('balanceId', '==', primaryBalanceId))),
    ]);

    const linkedDocIds: string[] = [];
    docsSnap.forEach((dSnap) => {
      const d = dSnap.data() as ErpDocument;
      const matchesRecord =
        d.recordId === existingPo.id || receipts.some((r) => d.recordId === r.id);
      const matchesLine =
        (d.poNumber || '').toUpperCase() === existingPo.poNumber.toUpperCase() &&
        (!d.itemCode || d.itemCode.toUpperCase() === existingPo.itemCode.toUpperCase());
      if (matchesRecord || matchesLine) {
        linkedDocIds.push(dSnap.id);
      }
    });

    const newStockItemId = sanitizeDocId(`itm_${itemCodeClean}`);
    const stockItemRef = doc(db, 'stockItems', newStockItemId);
    const oldStockItemId = sanitizeDocId(`itm_${existingPo.itemCode}`);
    const oldStockItemRef = oldStockItemId !== newStockItemId ? doc(db, 'stockItems', oldStockItemId) : null;

    const oldRegId = getPoSerialRegistryDocId(existingPo.projectId, Number(existingPo.serialNo) || 1);
    const newRegId = getPoSerialRegistryDocId(targetProjectId, requestedSerial);
    const oldRegRef = doc(db, 'poSerialRegistry', oldRegId);
    const newRegRef = oldRegId !== newRegId ? doc(db, 'poSerialRegistry', newRegId) : null;
    const targetBalRef =
      targetBalanceId !== primaryBalanceId ? doc(db, 'inventoryBalances', targetBalanceId) : null;

    await runTransaction(db, async (tx) => {
      const poRef = doc(db, 'purchaseOrders', existingPo.id);
      const balRef = doc(db, 'inventoryBalances', primaryBalanceId);

      const readRefs: Promise<Awaited<ReturnType<typeof tx.get>>>[] = [
        tx.get(poRef),
        tx.get(balRef),
        ...(targetBalRef ? [tx.get(targetBalRef)] : []),
        tx.get(stockItemRef),
        ...(oldStockItemRef ? [tx.get(oldStockItemRef)] : []),
        tx.get(oldRegRef),
        ...(newRegRef ? [tx.get(newRegRef)] : []),
        ...receipts.map((r) => tx.get(doc(db, 'stockReceipts', r.id))),
        ...issuesSnap.docs.map((d) => tx.get(d.ref)),
        ...returnsSnap.docs.map((d) => tx.get(d.ref)),
        ...linkedDocIds.map((id) => tx.get(doc(db, 'documents', id))),
      ];
      const snaps = await Promise.all(readRefs);
      let cursor = 0;
      const poSnap = snaps[cursor++];
      const balSnap = snaps[cursor++];
      const targetBalSnap = targetBalRef ? snaps[cursor++] : null;
      const stockItemSnap = snaps[cursor++];
      const oldStockItemSnap = oldStockItemRef ? snaps[cursor++] : null;
      const oldRegSnap = snaps[cursor++];
      const newRegSnap = newRegRef ? snaps[cursor++] : null;
      const receiptSnaps = receipts.map(() => snaps[cursor++]);
      const issueSnaps = issuesSnap.docs.map(() => snaps[cursor++]);
      const returnSnaps = returnsSnap.docs.map(() => snaps[cursor++]);
      const docSnaps = linkedDocIds.map(() => snaps[cursor++]);

      if (!poSnap.exists()) throw new Error('Purchase Order line no longer exists.');
      const livePo = poSnap.data() as PurchaseOrderLine;

      const stockDelta = round2(stockInQty - livePo.totalReceivedQty);
      const resolvedBalanceId = targetBalanceId;

      if (isProjectChanged && balSnap.exists() && targetBalRef) {
        const oldBal = balSnap.data() as InventoryBalance;
        const nextStockInTotal = round2(oldBal.stockInTotalQty + stockDelta);
        const nextBalQty = round2(nextStockInTotal - oldBal.netStockOutQty);
        if (nextStockInTotal < 0 || nextBalQty < 0) {
          throw new Error(
            `Cannot reduce Stock IN Quantity below already issued quantity (${oldBal.netStockOutQty} ${updates.uom.trim()} issued).`
          );
        }

        if (nextStockInTotal === 0 && oldBal.grossStockOutQty === 0) {
          activePath = `inventoryBalances/${balRef.id}`;
          tx.delete(balRef);
        } else if (targetBalSnap && targetBalSnap.exists()) {
          const destBal = targetBalSnap.data() as InventoryBalance;
          const mergedStockIn = round2(destBal.stockInTotalQty + nextStockInTotal);
          const mergedGrossOut = round2(destBal.grossStockOutQty + oldBal.grossStockOutQty);
          const mergedAcceptedRet = round2(destBal.acceptedReturnQty + oldBal.acceptedReturnQty);
          const mergedNetOut = round2(Math.max(0, mergedGrossOut - mergedAcceptedRet));
          const mergedBal = round2(Math.max(0, mergedStockIn - mergedNetOut));
          activePath = `inventoryBalances/${targetBalRef.id}`;
          tx.update(targetBalRef, {
            projectId: targetProjectId,
            projectCode: targetProjectCode,
            itemCode: truncateStr(itemCodeClean, 50),
            itemDescription: truncateStr(cleanDesc, 300),
            department: truncateStr(updates.department.trim(), 80),
            manufacturer: truncateStr(updates.manufacturer.trim(), 120),
            supplierName: truncateStr(updates.supplierName.trim(), 160),
            poNumber: truncateStr(poNumberClean, 60),
            uom: truncateStr(updates.uom.trim(), 30),
            unitPrice,
            stockInTotalQty: mergedStockIn,
            grossStockOutQty: mergedGrossOut,
            acceptedReturnQty: mergedAcceptedRet,
            netStockOutQty: mergedNetOut,
            balanceQty: mergedBal,
            inventoryValue: round2(mergedBal * unitPrice),
            expiryDate: truncateStr(updates.expiryDate?.trim() || destBal.expiryDate || '', 25),
            updatedAt: serverTimestamp(),
          });
          activePath = `inventoryBalances/${balRef.id}`;
          tx.delete(balRef);
        } else {
          const movedBalPayload: Record<string, unknown> = {
            projectId: targetProjectId,
            projectCode: targetProjectCode,
            itemCode: truncateStr(itemCodeClean, 50),
            itemDescription: truncateStr(cleanDesc, 300),
            department: truncateStr(updates.department.trim(), 80),
            manufacturer: truncateStr(updates.manufacturer.trim(), 120),
            supplierName: truncateStr(updates.supplierName.trim(), 160),
            poNumber: truncateStr(poNumberClean, 60),
            uom: truncateStr(updates.uom.trim(), 30),
            unitPrice,
            stockInTotalQty: nextStockInTotal,
            grossStockOutQty: oldBal.grossStockOutQty,
            acceptedReturnQty: oldBal.acceptedReturnQty,
            netStockOutQty: oldBal.netStockOutQty,
            balanceQty: nextBalQty,
            inventoryValue: round2(nextBalQty * unitPrice),
            updatedAt: serverTimestamp(),
          };
          if (updates.expiryDate?.trim() || oldBal.expiryDate) {
            movedBalPayload.expiryDate = truncateStr(updates.expiryDate?.trim() || oldBal.expiryDate || '', 25);
          }
          activePath = `inventoryBalances/${targetBalRef.id}`;
          tx.set(targetBalRef, movedBalPayload);
          activePath = `inventoryBalances/${balRef.id}`;
          tx.delete(balRef);
        }
      } else if (balSnap.exists()) {
        const bal = balSnap.data() as InventoryBalance;
        const nextStockInTotal = round2(bal.stockInTotalQty + stockDelta);
        const nextBalQty = round2(nextStockInTotal - bal.netStockOutQty);
        if (nextStockInTotal < 0 || nextBalQty < 0) {
          throw new Error(
            `Cannot reduce Stock IN Quantity below already issued quantity (${bal.netStockOutQty} ${updates.uom.trim()} issued).`
          );
        }

        activePath = `inventoryBalances/${balRef.id}`;
        if (nextStockInTotal === 0 && bal.grossStockOutQty === 0) {
          tx.delete(balRef);
        } else {
          tx.update(balRef, {
            projectId: targetProjectId,
            projectCode: targetProjectCode,
            itemCode: truncateStr(itemCodeClean, 50),
            itemDescription: truncateStr(cleanDesc, 300),
            department: truncateStr(updates.department.trim(), 80),
            manufacturer: truncateStr(updates.manufacturer.trim(), 120),
            supplierName: truncateStr(updates.supplierName.trim(), 160),
            poNumber: truncateStr(poNumberClean, 60),
            uom: truncateStr(updates.uom.trim(), 30),
            unitPrice,
            stockInTotalQty: nextStockInTotal,
            balanceQty: nextBalQty,
            inventoryValue: round2(nextBalQty * unitPrice),
            expiryDate: truncateStr(updates.expiryDate?.trim() || '', 25),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (stockInQty > 0) {
        const createBalRef = targetBalRef || balRef;
        activePath = `inventoryBalances/${createBalRef.id}`;
        const newBalPayload: Record<string, unknown> = {
          projectId: targetProjectId,
          projectCode: targetProjectCode,
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          department: truncateStr(updates.department.trim(), 80),
          manufacturer: truncateStr(updates.manufacturer.trim(), 120),
          supplierName: truncateStr(updates.supplierName.trim(), 160),
          poNumber: truncateStr(poNumberClean, 60),
          uom: truncateStr(updates.uom.trim(), 30),
          unitPrice,
          stockInTotalQty: stockInQty,
          grossStockOutQty: 0,
          acceptedReturnQty: 0,
          netStockOutQty: 0,
          balanceQty: stockInQty,
          inventoryValue: round2(stockInQty * unitPrice),
          updatedAt: serverTimestamp(),
        };
        if (updates.expiryDate?.trim()) {
          newBalPayload.expiryDate = truncateStr(updates.expiryDate.trim(), 25);
        }
        tx.set(createBalRef, newBalPayload);
      }

      // Sync linked receipts cleanly without duplicating records
      const existingReceiptSnaps = receiptSnaps.filter((s) => s.exists());
      let resolvedLastDn = dnTrim || livePo.lastDnNumber || '';
      let resolvedLastDate = recDateTrim || livePo.lastReceivedDate || '';

      if (existingReceiptSnaps.length === 0 && stockInQty > 0) {
        const newRecId = makeDocId('rec');
        activePath = `stockReceipts/${newRecId}`;
        const newRecPayload: Record<string, unknown> = {
          serialNo: Math.max(1, Number(updates.nextReceiptSerial) || 1),
          txRef: generateTxRef('GRN'),
          poLineId: existingPo.id,
          balanceId: resolvedBalanceId,
          projectId: targetProjectId,
          projectCode: targetProjectCode,
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          department: truncateStr(updates.department.trim(), 80),
          manufacturer: truncateStr(updates.manufacturer.trim(), 120),
          relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
          msrNo: truncateStr(updates.msrNo.trim(), 60),
          poDate: truncateStr(updates.poDate.trim(), 25),
          poNumber: truncateStr(poNumberClean, 60),
          dnNumber: truncateStr(dnTrim, 60),
          receivedDate: truncateStr(recDateTrim, 25),
          supplierName: truncateStr(updates.supplierName.trim(), 160),
          uom: truncateStr(updates.uom.trim(), 30),
          unitPrice,
          poOrderQty,
          stockInQty,
          remainingPoQtyAfter: remainingPoQty,
          totalAmount,
          vatRate,
          vatAmount,
          grandTotalAmount,
          poStatusAfter: poStatus,
          receivedBy: actor.uid,
          receivedByName: truncateStr(actor.displayName || actor.email || 'Authorized User', 120),
          createdAt: serverTimestamp(),
        };
        if (updates.expiryDate?.trim()) {
          newRecPayload.expiryDate = truncateStr(updates.expiryDate.trim(), 25);
        }
        if (updates.remarks?.trim()) {
          newRecPayload.remarks = truncateStr(updates.remarks.trim(), 500);
        }
        tx.set(doc(db, 'stockReceipts', newRecId), newRecPayload);
        resolvedLastDn = dnTrim;
        resolvedLastDate = recDateTrim;
      } else if (existingReceiptSnaps.length > 0 && stockInQty === 0) {
        for (const rSnap of existingReceiptSnaps) {
          activePath = `stockReceipts/${rSnap.id}`;
          tx.delete(rSnap.ref);
        }
        resolvedLastDn = '';
        resolvedLastDate = '';
      } else if (existingReceiptSnaps.length > 0) {
        const lastIdx = existingReceiptSnaps.length - 1;
        if (existingReceiptSnaps.length > 1 && stockDelta !== 0) {
          const latestRecData = existingReceiptSnaps[lastIdx].data() as StockReceipt;
          const nextLatestQty = round2(latestRecData.stockInQty + stockDelta);
          if (nextLatestQty <= 0) {
            const minAllowed = round2(livePo.totalReceivedQty - latestRecData.stockInQty + 0.01);
            throw new Error(
              `This PO has ${existingReceiptSnaps.length} Delivery Notes. Edit or delete earlier GRNs in Delivery Note History to reduce Stock IN below ${minAllowed} ${updates.uom.trim()}.`
            );
          }
        }

        for (let idx = 0; idx < existingReceiptSnaps.length; idx++) {
          const rSnap = existingReceiptSnaps[idx];
          const rData = rSnap.data() as StockReceipt;
          const isLatest = idx === lastIdx;
          const updatedQty = isLatest
            ? existingReceiptSnaps.length === 1
              ? stockInQty
              : round2(rData.stockInQty + stockDelta)
            : rData.stockInQty;
          const updatedDn = isLatest && dnTrim ? truncateStr(dnTrim, 60) : rData.dnNumber;
          const updatedRecDate = isLatest && recDateTrim ? truncateStr(recDateTrim, 25) : rData.receivedDate;
          if (isLatest) {
            resolvedLastDn = updatedDn;
            resolvedLastDate = updatedRecDate;
          }

          activePath = `stockReceipts/${rSnap.id}`;
          tx.update(rSnap.ref, {
            balanceId: resolvedBalanceId,
            projectId: targetProjectId,
            projectCode: targetProjectCode,
            itemCode: truncateStr(itemCodeClean, 50),
            itemDescription: truncateStr(cleanDesc, 300),
            department: truncateStr(updates.department.trim(), 80),
            manufacturer: truncateStr(updates.manufacturer.trim(), 120),
            relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
            msrNo: truncateStr(updates.msrNo.trim(), 60),
            poDate: truncateStr(updates.poDate.trim(), 25),
            poNumber: truncateStr(poNumberClean, 60),
            dnNumber: updatedDn,
            receivedDate: updatedRecDate,
            supplierName: truncateStr(updates.supplierName.trim(), 160),
            uom: truncateStr(updates.uom.trim(), 30),
            unitPrice,
            poOrderQty,
            stockInQty: updatedQty,
            remainingPoQtyAfter: isLatest ? remainingPoQty : rData.remainingPoQtyAfter,
            totalAmount,
            vatRate,
            vatAmount,
            grandTotalAmount,
            poStatusAfter: isLatest ? poStatus : rData.poStatusAfter,
            expiryDate: truncateStr(updates.expiryDate?.trim() || '', 25),
            ...(isLatest ? { remarks: truncateStr(updates.remarks?.trim() || '', 500) } : {}),
          });
        }
      }

      // Sync Stock Issues & Returns metadata without altering issued/returned quantities or approvals
      for (const iSnap of issueSnaps) {
        if (!iSnap.exists()) continue;
        const iss = iSnap.data() as StockIssue;
        activePath = `stockIssues/${iSnap.id}`;
        tx.update(iSnap.ref, {
          balanceId: resolvedBalanceId,
          projectId: targetProjectId,
          projectCode: targetProjectCode,
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          department: truncateStr(updates.department.trim(), 80),
          manufacturer: truncateStr(updates.manufacturer.trim(), 120),
          poNumber: truncateStr(poNumberClean, 60),
          supplierName: truncateStr(updates.supplierName.trim(), 160),
          uom: truncateStr(updates.uom.trim(), 30),
          unitPrice,
          totalAmount: round2(iss.stockOutQty * unitPrice),
          updatedAt: serverTimestamp(),
        });
      }

      for (const rSnap of returnSnaps) {
        if (!rSnap.exists()) continue;
        const ret = rSnap.data() as StockReturn;
        activePath = `stockReturns/${rSnap.id}`;
        tx.update(rSnap.ref, {
          balanceId: resolvedBalanceId,
          projectId: targetProjectId,
          projectCode: targetProjectCode,
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          poNumber: truncateStr(poNumberClean, 60),
          uom: truncateStr(updates.uom.trim(), 30),
          unitPrice,
          returnValue: round2(ret.returnQty * unitPrice),
          updatedAt: serverTimestamp(),
        });
      }

      // Sync linked Document Center metadata (Project, Item Code, Description, PO, DN, Supplier)
      for (const dSnap of docSnaps) {
        if (!dSnap.exists()) continue;
        const docData = dSnap.data() as ErpDocument;
        activePath = `documents/${dSnap.id}`;
        const updateDocFields: Record<string, unknown> = {
          projectId: targetProjectId,
          projectCode: targetProjectCode,
          poNumber: truncateStr(poNumberClean, 60),
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          supplierName: truncateStr(updates.supplierName.trim(), 160),
        };
        if (
          (docData.category === 'DELIVERY_NOTE' ||
            ((docData.category === 'MTC' || docData.category === 'SUPPLIER_VAT_INVOICE') && docData.dnNumber)) &&
          existingReceiptSnaps.length <= 1 &&
          resolvedLastDn
        ) {
          updateDocFields.dnNumber = truncateStr(resolvedLastDn, 60);
        }
        tx.update(dSnap.ref, updateDocFields);
      }

      // Keep Master Material Register in sync
      activePath = `stockItems/${newStockItemId}`;
      if (stockItemSnap.exists()) {
        const existingMat = stockItemSnap.data() as StockItem;
        tx.update(stockItemRef, {
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          department: truncateStr(updates.department.trim(), 80),
          manufacturer: truncateStr(updates.manufacturer.trim(), 120),
          relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
          uom: truncateStr(updates.uom.trim(), 30),
          defaultReorderLevel: existingMat.defaultReorderLevel ?? 0,
          ...(!existingMat.createdBy ? { createdBy: actor.uid } : {}),
          ...(!existingMat.createdAt ? { createdAt: serverTimestamp() } : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        const prevDefaultReorder =
          oldStockItemSnap && oldStockItemSnap.exists()
            ? (oldStockItemSnap.data() as StockItem).defaultReorderLevel ?? 0
            : 0;
        tx.set(stockItemRef, {
          itemCode: truncateStr(itemCodeClean, 50),
          itemDescription: truncateStr(cleanDesc, 300),
          department: truncateStr(updates.department.trim(), 80),
          manufacturer: truncateStr(updates.manufacturer.trim(), 120),
          relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
          uom: truncateStr(updates.uom.trim(), 30),
          defaultReorderLevel: prevDefaultReorder,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Sync poSerialRegistry if projectId or serialNo changed
      if (isProjectChanged || isSerialChanged) {
        if (oldRegSnap.exists() && newRegRef) {
          const oldRegData = oldRegSnap.data() as { poLineId?: string };
          if (!oldRegData.poLineId || oldRegData.poLineId === existingPo.id) {
            activePath = `poSerialRegistry/${oldRegId}`;
            tx.delete(oldRegRef);
          }
        }
        if (newRegRef) {
          const canClaimNew =
            !newRegSnap?.exists() ||
            (newRegSnap.data() as { poLineId?: string }).poLineId === existingPo.id;
          if (canClaimNew) {
            activePath = `poSerialRegistry/${newRegId}`;
            tx.set(newRegRef, {
              serialNo: requestedSerial,
              poLineId: existingPo.id,
              projectId: targetProjectId,
              createdBy: actor.uid,
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      // Update Purchase Order Line itself
      activePath = `purchaseOrders/${existingPo.id}`;
      tx.update(poRef, {
        serialNo: requestedSerial,
        projectId: targetProjectId,
        projectCode: targetProjectCode,
        itemCode: truncateStr(itemCodeClean, 50),
        itemDescription: truncateStr(cleanDesc, 300),
        department: truncateStr(updates.department.trim(), 80),
        manufacturer: truncateStr(updates.manufacturer.trim(), 120),
        relevantSystem: truncateStr(updates.relevantSystem.trim(), 120),
        msrNo: truncateStr(updates.msrNo.trim(), 60),
        poDate: truncateStr(updates.poDate.trim(), 25),
        poNumber: truncateStr(poNumberClean, 60),
        lastDnNumber: truncateStr(resolvedLastDn, 60),
        lastReceivedDate: truncateStr(resolvedLastDate, 25),
        supplierName: truncateStr(updates.supplierName.trim(), 160),
        uom: truncateStr(updates.uom.trim(), 30),
        unitPrice,
        poOrderQty,
        totalReceivedQty: stockInQty,
        remainingPoQty,
        totalAmount,
        vatRate,
        vatAmount,
        grandTotalAmount,
        poStatus,
        expiryDate: truncateStr(updates.expiryDate?.trim() || '', 25),
        remarks: truncateStr(updates.remarks?.trim() || '', 500),
        updatedAt: serverTimestamp(),
      });

      activePath = 'auditLogs';
      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'UPDATE',
        moduleName: 'Stock Update',
        recordId: existingPo.id,
        txRef,
        projectId: targetProjectId,
        projectCode: targetProjectCode,
        previousValues: truncateStr(
          JSON.stringify({
            serialNo: existingPo.serialNo,
            projectCode: existingPo.projectCode,
            itemCode: existingPo.itemCode,
            itemDescription: existingPo.itemDescription,
            poNumber: existingPo.poNumber,
            dnNumber: existingPo.lastDnNumber || '',
            poOrderQty: existingPo.poOrderQty,
            totalReceivedQty: existingPo.totalReceivedQty,
            unitPrice: existingPo.unitPrice,
            grandTotalAmount: existingPo.grandTotalAmount,
            supplierName: existingPo.supplierName,
            poStatus: existingPo.poStatus,
          }),
          3900
        ),
        updatedValues: truncateStr(
          JSON.stringify({
            serialNo: requestedSerial,
            projectCode: targetProjectCode,
            itemCode: itemCodeClean,
            itemDescription: cleanDesc,
            poNumber: poNumberClean,
            dnNumber: resolvedLastDn,
            poOrderQty,
            totalReceivedQty: stockInQty,
            unitPrice,
            grandTotalAmount,
            supplierName: updates.supplierName.trim(),
            poStatus,
          }),
          3900
        ),
        reason: truncateStr(updates.reason || 'Authorized full Stock Update modification', 500),
        timestamp: serverTimestamp(),
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Cannot reduce') ||
        error.message.includes('required') ||
        error.message.includes('must be') ||
        error.message.includes('already assigned') ||
        error.message.includes('Delivery Notes') ||
        error.message.includes('no longer exists'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, activePath);
  }
}

export async function createMultiMaterialPurchaseOrder(params: {
  actor: ActorInfo;
  projectId: string;
  projectCode: string;
  poNumber: string;
  poDate: string;
  msrNo: string;
  supplierName: string;
  vatRate: number;
  remarks?: string;
  lines: {
    itemCode: string;
    itemDescription: string;
    department: string;
    manufacturer: string;
    relevantSystem: string;
    uom: string;
    unitPrice: number;
    poOrderQty: number;
    expiryDate?: string;
    remarks?: string;
  }[];
  startPoSerial?: number;
  reservationLeaseId?: string;
  localMaxSerial?: number;
  knownActiveSerials?: number[];
}): Promise<{ poLineIds: string[]; assignedSerials: number[] }> {
  const {
    actor,
    projectId,
    projectCode,
    poNumber,
    poDate,
    msrNo,
    supplierName,
    vatRate,
    remarks,
    lines,
    startPoSerial,
    reservationLeaseId,
    localMaxSerial,
    knownActiveSerials = [],
  } = params;
  if (!poNumber.trim()) throw new Error('Purchase Order Number is required.');
  if (lines.length === 0) throw new Error('Add at least one material line item to the Purchase Order.');

  // Lightweight O(1) validation using live known serials + counter doc (avoids scanning 5000+ POs per line)
  const counterSnap = await getDoc(doc(db, 'counters', getPoCounterDocId(projectId))).catch(() => null);
  const counterData = counterSnap && counterSnap.exists() ? (counterSnap.data() as Record<string, unknown>) : null;
  const counterLast = Math.max(0, Math.floor(Number(counterData?.lastIssuedSerial) || 0));
  const hintMax = Math.max(counterLast, Math.max(0, Math.floor(Number(localMaxSerial) || 0)));
  const otherActiveLeases = prunePoSerialLeases(
    normalizeLeasesMap(counterData?.leases),
    Date.now(),
    reservationLeaseId
  );

  const seedActiveSet = new Set<number>(knownActiveSerials);
  if (!startPoSerial && hintMax > 0) {
    seedActiveSet.add(hintMax);
  }

  const batchValidation = computeSequentialPoSerialBatch({
    startSerial: startPoSerial,
    count: lines.length,
    activeSerials: seedActiveSet,
    otherActiveLeases,
    ownLeaseId: reservationLeaseId,
  });
  if (!batchValidation.valid) {
    throw new Error(batchValidation.error);
  }

  const batchSerials = batchValidation.serials;
  const createdIds: string[] = [];
  const assignedSerials: number[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const res = await createPurchaseOrderAndOptionalReceipt(
      actor,
      {
        serialNo: batchSerials[idx],
        localMaxSerial: Math.max(hintMax, batchSerials[idx] - 1),
        reservationLeaseId: idx === 0 ? reservationLeaseId : undefined,
        projectId,
        projectCode,
        itemCode: line.itemCode,
        itemDescription: cleanItemDescription(line.itemDescription),
        department: line.department,
        manufacturer: line.manufacturer,
        relevantSystem: line.relevantSystem || 'General MEP',
        msrNo,
        poDate,
        poNumber: poNumber.trim(),
        supplierName: supplierName.trim(),
        uom: line.uom,
        unitPrice: line.unitPrice,
        poOrderQty: line.poOrderQty,
        vatRate,
        initialStockInQty: 0,
        expiryDate: line.expiryDate,
        remarks: line.remarks || remarks,
        confirmReceiptNow: false,
      },
      1
    );
    createdIds.push(res.poLineId);
    assignedSerials.push(res.assignedSerialNo);
  }

  return { poLineIds: createdIds, assignedSerials };
}

export async function updateStockReceipt(params: {
  actor: ActorInfo;
  receipt: StockReceipt;
  dnNumber: string;
  receivedDate: string;
  stockInQty: number;
  expiryDate?: string;
  remarks?: string;
  reason: string;
  allowOverReceive?: boolean;
}): Promise<void> {
  const { actor, receipt, dnNumber, receivedDate, stockInQty, expiryDate, remarks, reason, allowOverReceive } = params;
  const newQty = round2(stockInQty);
  if (newQty <= 0) throw new Error('Stock IN quantity must be greater than zero.');
  if (!dnNumber.trim()) throw new Error('DN Number is required.');
  if (!receivedDate.trim()) throw new Error('Received Date is required.');

  const delta = round2(newQty - receipt.stockInQty);
  const txRef = generateTxRef('GRNED');

  try {
    await runTransaction(db, async (tx) => {
      const recRef = doc(db, 'stockReceipts', receipt.id);
      const poRef = doc(db, 'purchaseOrders', receipt.poLineId);
      const balRef = doc(db, 'inventoryBalances', receipt.balanceId);

      const [recSnap, poSnap, balSnap] = await Promise.all([tx.get(recRef), tx.get(poRef), tx.get(balRef)]);
      if (!recSnap.exists()) throw new Error('Stock receipt record no longer exists.');
      if (!poSnap.exists()) throw new Error('Linked Purchase Order line no longer exists.');
      if (!balSnap.exists()) throw new Error('Linked inventory balance record no longer exists.');

      const po = poSnap.data() as PurchaseOrderLine;
      const bal = balSnap.data() as InventoryBalance;

      const newTotalReceived = round2(po.totalReceivedQty + delta);
      if (newTotalReceived < 0) throw new Error('Total received quantity cannot be negative.');
      const newRemaining = round2(po.poOrderQty - newTotalReceived);
      if (newRemaining < 0 && !allowOverReceive) {
        throw new Error(`Revised receipt exceeds PO Order Quantity (${po.poOrderQty}).`);
      }

      const newStockInTotal = round2(bal.stockInTotalQty + delta);
      const newBalQty = round2(newStockInTotal - bal.netStockOutQty);
      if (newBalQty < 0) {
        throw new Error(
          `Cannot reduce receipt below already issued quantity! Net Stock OUT is ${bal.netStockOutQty} ${bal.uom}.`
        );
      }

      const newStatus: POStatus =
        newTotalReceived <= 0 ? 'Pending' : newRemaining <= 0 ? 'Fully Received' : 'Partially Received';

      tx.update(poRef, {
        totalReceivedQty: newTotalReceived,
        remainingPoQty: newRemaining,
        poStatus: newStatus,
        lastDnNumber: truncateStr(dnNumber.trim(), 60),
        lastReceivedDate: truncateStr(receivedDate.trim(), 25),
        expiryDate: expiryDate?.trim() || po.expiryDate || '',
        updatedAt: serverTimestamp(),
      });

      tx.update(balRef, {
        stockInTotalQty: newStockInTotal,
        balanceQty: newBalQty,
        inventoryValue: round2(newBalQty * bal.unitPrice),
        expiryDate: expiryDate?.trim() || bal.expiryDate || '',
        updatedAt: serverTimestamp(),
      });

      tx.update(recRef, {
        dnNumber: truncateStr(dnNumber.trim(), 60),
        receivedDate: truncateStr(receivedDate.trim(), 25),
        stockInQty: newQty,
        remainingPoQtyAfter: newRemaining,
        poStatusAfter: newStatus,
        expiryDate: truncateStr(expiryDate?.trim() || '', 25),
        remarks: truncateStr(remarks?.trim() || '', 500),
      });

      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'UPDATE',
        moduleName: 'Stock Update',
        recordId: receipt.id,
        txRef,
        projectId: receipt.projectId,
        projectCode: receipt.projectCode,
        previousValues: truncateStr(
          JSON.stringify({ dnNumber: receipt.dnNumber, receivedDate: receipt.receivedDate, stockInQty: receipt.stockInQty }),
          3900
        ),
        updatedValues: truncateStr(
          JSON.stringify({ dnNumber: dnNumber.trim(), receivedDate: receivedDate.trim(), stockInQty: newQty }),
          3900
        ),
        reason: reason || 'Edited Stock IN receipt record',
        timestamp: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('exceeds') || error.message.includes('below') || error.message.includes('negative'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `stockReceipts/${receipt.id}`);
  }
}

export async function deleteStockReceipt(actor: ActorInfo, receipt: StockReceipt, reason: string): Promise<void> {
  const txRef = generateTxRef('GRNDEL');
  try {
    await runTransaction(db, async (tx) => {
      const recRef = doc(db, 'stockReceipts', receipt.id);
      const poRef = doc(db, 'purchaseOrders', receipt.poLineId);
      const balRef = doc(db, 'inventoryBalances', receipt.balanceId);

      const [recSnap, poSnap, balSnap] = await Promise.all([tx.get(recRef), tx.get(poRef), tx.get(balRef)]);
      if (!recSnap.exists()) throw new Error('Stock receipt record no longer exists.');
      const currentRec = recSnap.data() as StockReceipt;

      if (balSnap.exists()) {
        const bal = balSnap.data() as InventoryBalance;
        const newStockInTotal = round2(bal.stockInTotalQty - currentRec.stockInQty);
        const newBalQty = round2(newStockInTotal - bal.netStockOutQty);
        if (newStockInTotal < 0 || newBalQty < 0) {
          throw new Error(
            `Cannot delete receipt DN "${currentRec.dnNumber}" because ${bal.netStockOutQty} ${bal.uom} has already been issued from this stock batch.`
          );
        }
        if (newStockInTotal <= 0 && bal.grossStockOutQty <= 0) {
          tx.delete(balRef);
        } else {
          tx.update(balRef, {
            stockInTotalQty: newStockInTotal,
            balanceQty: newBalQty,
            inventoryValue: round2(newBalQty * bal.unitPrice),
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (poSnap.exists()) {
        const po = poSnap.data() as PurchaseOrderLine;
        const newTotalReceived = Math.max(0, round2(po.totalReceivedQty - currentRec.stockInQty));
        const newRemaining = round2(po.poOrderQty - newTotalReceived);
        const newStatus: POStatus =
          newTotalReceived <= 0 ? 'Pending' : newRemaining <= 0 ? 'Fully Received' : 'Partially Received';
        tx.update(poRef, {
          totalReceivedQty: newTotalReceived,
          remainingPoQty: newRemaining,
          poStatus: newStatus,
          updatedAt: serverTimestamp(),
        });
      }

      tx.delete(recRef);

      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'DELETE',
        moduleName: 'Stock Update',
        recordId: receipt.id,
        txRef,
        projectId: currentRec.projectId,
        projectCode: currentRec.projectCode,
        previousValues: truncateStr(
          JSON.stringify({
            poNumber: currentRec.poNumber,
            dnNumber: currentRec.dnNumber,
            itemCode: currentRec.itemCode,
            stockInQty: currentRec.stockInQty,
          }),
          3900
        ),
        updatedValues: '{}',
        reason: reason || `Deleted Stock IN receipt DN ${currentRec.dnNumber}`,
        timestamp: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Cannot delete') || error.message.includes('no longer exists'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `stockReceipts/${receipt.id}`);
  }
}

export async function deletePurchaseOrderLine(actor: ActorInfo, po: PurchaseOrderLine, reason: string): Promise<void> {
  if (po.totalReceivedQty > 0) {
    throw new Error('Cannot delete a Purchase Order that already has confirmed stock receipts. Reverse or delete its GRN receipts first.');
  }
  const txRef = generateTxRef('PODEL');
  try {
    await runTransaction(db, async (tx) => {
      const poRef = doc(db, 'purchaseOrders', po.id);
      const projRegRef = doc(db, 'poSerialRegistry', getPoSerialRegistryDocId(po.projectId, Number(po.serialNo)));
      const legacyRegRef = doc(db, 'poSerialRegistry', sanitizeDocId(`po_${Number(po.serialNo)}`));

      const [poSnap, projRegSnap, legacyRegSnap] = await Promise.all([
        tx.get(poRef),
        tx.get(projRegRef),
        tx.get(legacyRegRef),
      ]);

      if (!poSnap.exists()) {
        throw new Error('Purchase Order record no longer exists.');
      }

      tx.delete(poRef);

      if (projRegSnap.exists()) {
        const reg = projRegSnap.data() as { poLineId?: string };
        if (!reg.poLineId || reg.poLineId === po.id) {
          tx.delete(projRegRef);
        }
      }
      if (legacyRegSnap.exists()) {
        const reg = legacyRegSnap.data() as { poLineId?: string };
        if (reg.poLineId === po.id) {
          tx.delete(legacyRegRef);
        }
      }

      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'DELETE',
        moduleName: 'Stock Update',
        recordId: po.id,
        txRef,
        projectId: po.projectId,
        projectCode: po.projectCode,
        previousValues: truncateStr(
          JSON.stringify({ serialNo: po.serialNo, poNumber: po.poNumber, itemCode: po.itemCode, poOrderQty: po.poOrderQty }),
          3900
        ),
        updatedValues: '{}',
        reason: truncateStr(reason || 'Deleted pending Purchase Order line', 500),
        timestamp: serverTimestamp(),
      });
    });
    await resequenceProjectPurchaseOrders(actor, po.projectId, [Number(po.serialNo)]).catch(() => false);
  } catch (error) {
    if (error instanceof Error && error.message.includes('no longer exists')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `purchaseOrders/${po.id}`);
  }
}

// ============================================================================
// STOCK OUT MODULE (ISSUE & STOCK RETURN WORKFLOW)
// ============================================================================

export interface CreateStockIssueInput {
  serialNo: number;
  balanceId: string;
  projectId: string;
  projectCode: string;
  issueDate: string;
  sirNo: string;
  issuedToLocation: string;
  requestedBy: string;
  stockOutQty: number;
  stockReturnNote?: string;
}

export async function createStockIssue(actor: ActorInfo, input: CreateStockIssueInput): Promise<string> {
  const qty = round2(input.stockOutQty);
  if (qty <= 0) throw new Error('Stock Out Quantity must be greater than zero.');
  if (!input.sirNo.trim()) throw new Error('SIR-NO is required.');

  const issueId = makeDocId('iss');
  const txRef = generateTxRef('SIR');

  try {
    await runTransaction(db, async (tx) => {
      const balRef = doc(db, 'inventoryBalances', input.balanceId);
      const balSnap = await tx.get(balRef);
      if (!balSnap.exists()) throw new Error('Selected inventory balance record does not exist.');
      const bal = balSnap.data() as InventoryBalance;

      if (bal.projectId !== input.projectId) {
        throw new Error('Project mismatch between selected stock balance and issue project.');
      }
      if (qty > bal.balanceQty) {
        throw new Error(
          `Insufficient stock! Available balance for ${bal.itemCode} (PO ${bal.poNumber}) is ${bal.balanceQty} ${bal.uom}, requested ${qty} ${bal.uom}.`
        );
      }

      const newGrossOut = round2(bal.grossStockOutQty + qty);
      const newNetOut = round2(newGrossOut - bal.acceptedReturnQty);
      const newBal = round2(bal.stockInTotalQty - newNetOut);
      if (newBal < 0) {
        throw new Error('Negative inventory balance is strictly prohibited.');
      }

      const totalAmount = round2(qty * bal.unitPrice);

      tx.update(balRef, {
        grossStockOutQty: newGrossOut,
        netStockOutQty: newNetOut,
        balanceQty: newBal,
        inventoryValue: round2(newBal * bal.unitPrice),
        updatedAt: serverTimestamp(),
      });

      const issuePayload: Record<string, unknown> = {
        serialNo: input.serialNo,
        txRef,
        balanceId: input.balanceId,
        projectId: bal.projectId,
        projectCode: bal.projectCode,
        issueDate: truncateStr(input.issueDate.trim(), 25),
        sirNo: truncateStr(input.sirNo.trim(), 60),
        itemCode: bal.itemCode,
        itemDescription: cleanItemDescription(bal.itemDescription),
        department: bal.department,
        manufacturer: bal.manufacturer,
        poNumber: bal.poNumber,
        supplierName: bal.supplierName,
        uom: bal.uom,
        unitPrice: bal.unitPrice,
        stockOutQty: qty,
        totalAmount,
        issuedToLocation: truncateStr(input.issuedToLocation.trim(), 160),
        requestedBy: truncateStr(input.requestedBy.trim(), 120),
        returnedQty: 0,
        issuedBy: actor.uid,
        issuedByName: truncateStr(actor.displayName || actor.email, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (input.stockReturnNote?.trim()) {
        issuePayload.stockReturnNote = truncateStr(input.stockReturnNote.trim(), 300);
      }
      tx.set(doc(db, 'stockIssues', issueId), issuePayload);

      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'STOCK OUT',
        moduleName: 'Stock Out',
        recordId: issueId,
        txRef,
        projectId: bal.projectId,
        projectCode: bal.projectCode,
        previousValues: truncateStr(JSON.stringify({ balanceQty: bal.balanceQty }), 3900),
        updatedValues: truncateStr(JSON.stringify({ projectCode: bal.projectCode, sirNo: input.sirNo.trim(), itemCode: bal.itemCode, poNumber: bal.poNumber, stockOutQty: qty, newBalance: newBal }), 3900),
        reason: `Issued material to ${input.issuedToLocation.trim()}`,
        timestamp: serverTimestamp(),
      });
    });

    return issueId;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Insufficient') || error.message.includes('prohibited') || error.message.includes('mismatch'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `stockIssues/${issueId}`);
  }
}

export interface MultiLineStockIssueHeader {
  startSerialNo: number;
  projectId: string;
  projectCode: string;
  issueDate: string;
  sirNo: string;
  issuedToLocation: string;
  requestedBy: string;
  stockReturnNote?: string;
}

export interface MultiLineStockIssueLineInput {
  balanceId: string;
  stockOutQty: number;
}

export interface MultiLineStockIssueResult {
  issueIds: string[];
  createdIssues: StockIssue[];
}

export async function createMultiLineStockIssue(
  actor: ActorInfo,
  header: MultiLineStockIssueHeader,
  lines: MultiLineStockIssueLineInput[]
): Promise<MultiLineStockIssueResult> {
  const cleanSirNo = truncateStr(header.sirNo.trim(), 60);
  const cleanIssueDate = truncateStr(header.issueDate.trim(), 25);
  const cleanLocation = truncateStr(header.issuedToLocation.trim(), 160);
  const cleanRequestedBy = truncateStr(header.requestedBy.trim(), 120);
  const cleanNote = header.stockReturnNote?.trim()
    ? truncateStr(header.stockReturnNote.trim(), 300)
    : undefined;

  if (!cleanSirNo) throw new Error('SIR-NO is required.');
  if (!cleanIssueDate) throw new Error('Date of Issue is required.');
  if (!cleanLocation) throw new Error('Issued to Location is required.');
  if (!cleanRequestedBy) throw new Error('Requested by is required.');
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('Add at least one material line item to issue stock.');
  }

  const normalizedLines = lines.map((line, index) => {
    const qty = round2(Number(line.stockOutQty) || 0);
    if (!line.balanceId) {
      throw new Error(`Line #${index + 1}: Select an Item Code and Purchase Order.`);
    }
    if (qty <= 0) {
      throw new Error(`Line #${index + 1}: Stock Out Quantity must be greater than zero.`);
    }
    return { balanceId: line.balanceId, stockOutQty: qty };
  });

  if (normalizedLines.length === 1) {
    const singleLine = normalizedLines[0];
    const issueId = await createStockIssue(actor, {
      serialNo: header.startSerialNo,
      balanceId: singleLine.balanceId,
      projectId: header.projectId,
      projectCode: header.projectCode,
      issueDate: cleanIssueDate,
      sirNo: cleanSirNo,
      issuedToLocation: cleanLocation,
      requestedBy: cleanRequestedBy,
      stockOutQty: singleLine.stockOutQty,
      stockReturnNote: cleanNote,
    });
    const createdSnap = await getDoc(doc(db, 'stockIssues', issueId)).catch(() => null);
    const createdIssues: StockIssue[] =
      createdSnap && createdSnap.exists()
        ? [{ ...(createdSnap.data() as Omit<StockIssue, 'id'>), id: issueId }]
        : [];
    return { issueIds: [issueId], createdIssues };
  }

  const baseTxRef = generateTxRef('SIR');
  const actorUid = auth.currentUser?.uid || actor.uid;
  const issuedByName = truncateStr(actor.displayName || actor.email || 'Store User', 120);
  const uniqueBalanceIds = Array.from(new Set(normalizedLines.map((l) => l.balanceId)));
  const issueIds = normalizedLines.map(() => makeDocId('iss'));
  const createdIssues: StockIssue[] = [];

  try {
    await runTransaction(db, async (tx) => {
      createdIssues.length = 0;

      // 1. Read all unique inventory balances before any writes
      const balanceSnaps = await Promise.all(
        uniqueBalanceIds.map((balId) => tx.get(doc(db, 'inventoryBalances', balId)))
      );
      const balanceMap = new Map<string, InventoryBalance>();
      for (let i = 0; i < uniqueBalanceIds.length; i++) {
        const balId = uniqueBalanceIds[i];
        const snap = balanceSnaps[i];
        if (!snap.exists()) {
          throw new Error('One of the selected inventory balance records no longer exists.');
        }
        const bal = snap.data() as InventoryBalance;
        if (bal.projectId !== header.projectId) {
          throw new Error(
            `Project mismatch for ${bal.itemCode} (PO ${bal.poNumber}). All SIR lines must belong to the same project.`
          );
        }
        balanceMap.set(balId, bal);
      }

      // 2. Aggregate requested qty per balanceId and verify sufficient balance
      const qtyByBalance = new Map<string, number>();
      for (const line of normalizedLines) {
        qtyByBalance.set(line.balanceId, round2((qtyByBalance.get(line.balanceId) || 0) + line.stockOutQty));
      }

      const updatedBalanceState = new Map<
        string,
        { newGrossOut: number; newNetOut: number; newBal: number; unitPrice: number }
      >();

      for (const [balId, requestedTotal] of qtyByBalance.entries()) {
        const bal = balanceMap.get(balId)!;
        if (requestedTotal > bal.balanceQty) {
          throw new Error(
            `Insufficient stock! Available balance for ${bal.itemCode} (PO ${bal.poNumber}) is ${bal.balanceQty} ${bal.uom}, total requested across lines is ${requestedTotal} ${bal.uom}.`
          );
        }
        const newGrossOut = round2(bal.grossStockOutQty + requestedTotal);
        const newNetOut = round2(newGrossOut - bal.acceptedReturnQty);
        const newBal = round2(bal.stockInTotalQty - newNetOut);
        if (newBal < 0) {
          throw new Error('Negative inventory balance is strictly prohibited.');
        }
        updatedBalanceState.set(balId, {
          newGrossOut,
          newNetOut,
          newBal,
          unitPrice: bal.unitPrice,
        });
      }

      // 3. Apply atomic inventory balance deductions
      for (const [balId, nextState] of updatedBalanceState.entries()) {
        tx.update(doc(db, 'inventoryBalances', balId), {
          grossStockOutQty: nextState.newGrossOut,
          netStockOutQty: nextState.newNetOut,
          balanceQty: nextState.newBal,
          inventoryValue: round2(nextState.newBal * nextState.unitPrice),
          updatedAt: serverTimestamp(),
        });
      }

      // 4. Create each StockIssue line sharing the same SIR-NO
      let grandTotalAmount = 0;
      const lineSummaries: { itemCode: string; poNumber: string; stockOutQty: number }[] = [];

      for (let i = 0; i < normalizedLines.length; i++) {
        const line = normalizedLines[i];
        const bal = balanceMap.get(line.balanceId)!;
        const issueId = issueIds[i];
        const lineTxRef = truncateStr(`${baseTxRef}-${String(i + 1).padStart(2, '0')}`, 40);
        const serialNo = Math.max(1, Number(header.startSerialNo) + i);
        const totalAmount = round2(line.stockOutQty * bal.unitPrice);
        grandTotalAmount = round2(grandTotalAmount + totalAmount);
        lineSummaries.push({
          itemCode: bal.itemCode,
          poNumber: bal.poNumber,
          stockOutQty: line.stockOutQty,
        });

        const cleanDesc = cleanItemDescription(bal.itemDescription);
        const issuePayload: Record<string, unknown> = {
          serialNo,
          txRef: lineTxRef,
          balanceId: line.balanceId,
          projectId: bal.projectId,
          projectCode: bal.projectCode,
          issueDate: cleanIssueDate,
          sirNo: cleanSirNo,
          itemCode: bal.itemCode,
          itemDescription: cleanDesc,
          department: bal.department,
          manufacturer: bal.manufacturer,
          poNumber: bal.poNumber,
          supplierName: bal.supplierName,
          uom: bal.uom,
          unitPrice: bal.unitPrice,
          stockOutQty: line.stockOutQty,
          totalAmount,
          issuedToLocation: cleanLocation,
          requestedBy: cleanRequestedBy,
          returnedQty: 0,
          issuedBy: actorUid,
          issuedByName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanNote) {
          issuePayload.stockReturnNote = cleanNote;
        }
        tx.set(doc(db, 'stockIssues', issueId), issuePayload);

        createdIssues.push({
          id: issueId,
          serialNo,
          txRef: lineTxRef,
          balanceId: line.balanceId,
          projectId: bal.projectId,
          projectCode: bal.projectCode,
          issueDate: cleanIssueDate,
          sirNo: cleanSirNo,
          itemCode: bal.itemCode,
          itemDescription: cleanDesc,
          department: bal.department,
          manufacturer: bal.manufacturer,
          poNumber: bal.poNumber,
          supplierName: bal.supplierName,
          uom: bal.uom,
          unitPrice: bal.unitPrice,
          stockOutQty: line.stockOutQty,
          totalAmount,
          issuedToLocation: cleanLocation,
          requestedBy: cleanRequestedBy,
          returnedQty: 0,
          stockReturnNote: cleanNote,
          issuedBy: actorUid,
          issuedByName,
        });
      }

      // 5. Consolidated Audit Log entry
      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'STOCK OUT',
        moduleName: 'Stock Out',
        recordId: issueIds[0],
        txRef: truncateStr(baseTxRef, 40),
        projectId: header.projectId,
        projectCode: header.projectCode,
        previousValues: '{}',
        updatedValues: truncateStr(
          JSON.stringify({
            projectCode: header.projectCode,
            sirNo: cleanSirNo,
            lineCount: normalizedLines.length,
            totalAmount: grandTotalAmount,
            lines: lineSummaries,
          }),
          3900
        ),
        reason: `Multi-line SIR (${normalizedLines.length} lines) issued to ${cleanLocation}`,
        timestamp: serverTimestamp(),
      });
    });

    return { issueIds, createdIssues };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient') ||
        error.message.includes('prohibited') ||
        error.message.includes('mismatch') ||
        error.message.includes('no longer exists'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `stockIssues/${issueIds[0]}`);
  }
}

export async function updateStockIssue(params: {
  actor: ActorInfo;
  issue: StockIssue;
  issueDate: string;
  sirNo: string;
  stockOutQty: number;
  issuedToLocation: string;
  requestedBy: string;
  stockReturnNote?: string;
  reason: string;
}): Promise<void> {
  const { actor, issue, issueDate, sirNo, stockOutQty, issuedToLocation, requestedBy, stockReturnNote, reason } = params;
  const newQty = round2(stockOutQty);
  if (newQty <= 0) throw new Error('Stock Out Quantity must be greater than zero.');
  if (!sirNo.trim()) throw new Error('SIR-NO is required.');
  if (newQty < issue.returnedQty) {
    throw new Error(`Revised quantity (${newQty}) cannot be less than already returned quantity (${issue.returnedQty}).`);
  }

  const txRef = generateTxRef('SIRED');

  try {
    await runTransaction(db, async (tx) => {
      const issueRef = doc(db, 'stockIssues', issue.id);
      const balRef = doc(db, 'inventoryBalances', issue.balanceId);
      const [issueSnap, balSnap] = await Promise.all([tx.get(issueRef), tx.get(balRef)]);
      if (!issueSnap.exists()) throw new Error('Stock issue record not found.');
      if (!balSnap.exists()) throw new Error('Linked inventory balance record not found.');

      const currentIssue = issueSnap.data() as StockIssue;
      const bal = balSnap.data() as InventoryBalance;

      const delta = round2(newQty - currentIssue.stockOutQty);
      const newGrossOut = round2(bal.grossStockOutQty + delta);
      const newNetOut = round2(newGrossOut - bal.acceptedReturnQty);
      const newBal = round2(bal.stockInTotalQty - newNetOut);

      if (newBal < 0) {
        const maxAllowed = round2(bal.balanceQty + currentIssue.stockOutQty);
        throw new Error(
          `Insufficient stock! Maximum allowable Stock Out quantity for ${bal.itemCode} is ${maxAllowed} ${bal.uom}.`
        );
      }

      const newTotalAmount = round2(newQty * currentIssue.unitPrice);

      tx.update(balRef, {
        grossStockOutQty: Math.max(0, newGrossOut),
        netStockOutQty: Math.max(0, newNetOut),
        balanceQty: newBal,
        inventoryValue: round2(newBal * bal.unitPrice),
        updatedAt: serverTimestamp(),
      });

      const issueUpdates: Record<string, unknown> = {
        issueDate: truncateStr(issueDate.trim(), 25),
        sirNo: truncateStr(sirNo.trim(), 60),
        stockOutQty: newQty,
        totalAmount: newTotalAmount,
        issuedToLocation: truncateStr(issuedToLocation.trim(), 160),
        requestedBy: truncateStr(requestedBy.trim(), 120),
        updatedAt: serverTimestamp(),
      };
      if (stockReturnNote !== undefined) {
        issueUpdates.stockReturnNote = truncateStr(stockReturnNote.trim(), 300);
      }
      tx.update(issueRef, issueUpdates);

      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'UPDATE',
        moduleName: 'Stock Out',
        recordId: issue.id,
        txRef,
        projectId: currentIssue.projectId,
        projectCode: currentIssue.projectCode,
        previousValues: truncateStr(
          JSON.stringify({
            sirNo: currentIssue.sirNo,
            issueDate: currentIssue.issueDate,
            stockOutQty: currentIssue.stockOutQty,
            issuedToLocation: currentIssue.issuedToLocation,
            balanceQty: bal.balanceQty,
          }),
          3900
        ),
        updatedValues: truncateStr(
          JSON.stringify({
            sirNo: sirNo.trim(),
            issueDate: issueDate.trim(),
            stockOutQty: newQty,
            issuedToLocation: issuedToLocation.trim(),
            balanceQty: newBal,
          }),
          3900
        ),
        reason: reason || 'Edited Stock Out transaction',
        timestamp: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Insufficient') || error.message.includes('less than'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `stockIssues/${issue.id}`);
  }
}

export async function deleteStockIssue(actor: ActorInfo, issue: StockIssue, reason: string): Promise<void> {
  const txRef = generateTxRef('SIRDEL');
  try {
    await runTransaction(db, async (tx) => {
      const issueRef = doc(db, 'stockIssues', issue.id);
      const balRef = doc(db, 'inventoryBalances', issue.balanceId);
      const [issueSnap, balSnap] = await Promise.all([tx.get(issueRef), tx.get(balRef)]);
      if (!issueSnap.exists()) throw new Error('Stock issue record no longer exists.');
      const currentIssue = issueSnap.data() as StockIssue;

      if (currentIssue.returnedQty > 0) {
        throw new Error(
          `Cannot delete Stock Out SIR "${currentIssue.sirNo}" because ${currentIssue.returnedQty} ${currentIssue.uom} has accepted returns. Delete linked return records first.`
        );
      }

      if (balSnap.exists()) {
        const bal = balSnap.data() as InventoryBalance;
        const newGrossOut = Math.max(0, round2(bal.grossStockOutQty - currentIssue.stockOutQty));
        const newNetOut = Math.max(0, round2(newGrossOut - bal.acceptedReturnQty));
        const newBal = round2(bal.stockInTotalQty - newNetOut);
        tx.update(balRef, {
          grossStockOutQty: newGrossOut,
          netStockOutQty: newNetOut,
          balanceQty: Math.max(0, newBal),
          inventoryValue: round2(Math.max(0, newBal) * bal.unitPrice),
          updatedAt: serverTimestamp(),
        });
      }

      tx.delete(issueRef);
      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'DELETE',
        moduleName: 'Stock Out',
        recordId: issue.id,
        txRef,
        projectId: currentIssue.projectId,
        projectCode: currentIssue.projectCode,
        previousValues: truncateStr(
          JSON.stringify({
            sirNo: currentIssue.sirNo,
            itemCode: currentIssue.itemCode,
            poNumber: currentIssue.poNumber,
            stockOutQty: currentIssue.stockOutQty,
          }),
          3900
        ),
        updatedValues: '{}',
        reason: reason || `Deleted Stock Out SIR ${currentIssue.sirNo}`,
        timestamp: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Cannot delete') || error.message.includes('no longer exists'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `stockIssues/${issue.id}`);
  }
}

export async function createStockReturnRequest(params: {
  actor: ActorInfo;
  issue: StockIssue;
  serialNo: number;
  returnQty: number;
  returnDate: string;
  returnCondition: ReturnCondition;
  receivedBy: string;
  reason: string;
}): Promise<string> {
  const { actor, issue, serialNo, returnQty, returnDate, returnCondition, receivedBy, reason } = params;
  const qty = round2(returnQty);
  const maxReturnable = round2(issue.stockOutQty - issue.returnedQty);
  if (qty <= 0) throw new Error('Return quantity must be greater than zero.');
  if (qty > maxReturnable) {
    throw new Error(`Return quantity (${qty}) exceeds unreturned issued quantity (${maxReturnable}).`);
  }

  const returnId = makeDocId('ret');
  const txRef = generateTxRef('RET');
  const returnValue = round2(qty * issue.unitPrice);

  try {
    await setDoc(doc(db, 'stockReturns', returnId), {
      serialNo,
      txRef,
      issueId: issue.id,
      balanceId: issue.balanceId,
      projectId: issue.projectId,
      projectCode: issue.projectCode,
      originalSirNo: issue.sirNo,
      itemCode: issue.itemCode,
      itemDescription: cleanItemDescription(issue.itemDescription),
      poNumber: issue.poNumber,
      uom: issue.uom,
      unitPrice: issue.unitPrice,
      returnQty: qty,
      returnValue,
      returnDate: truncateStr(returnDate.trim(), 25),
      returnCondition,
      receivedBy: truncateStr(receivedBy.trim(), 120),
      approvedBy: '',
      approvalStatus: 'Pending Approval',
      reason: truncateStr(reason.trim(), 500),
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await logAudit({
      actor,
      action: 'STOCK RETURN',
      moduleName: 'Stock Out',
      recordId: returnId,
      txRef,
      projectId: issue.projectId,
      projectCode: issue.projectCode,
      previousValues: {},
      updatedValues: { originalSirNo: issue.sirNo, returnQty: qty, returnCondition, status: 'Pending Approval' },
      reason: reason || 'Logged unused material return awaiting approval',
    });

    return returnId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `stockReturns/${returnId}`);
  }
}

export async function processStockReturnDecision(params: {
  actor: ActorInfo;
  stockReturn: StockReturn;
  decision: 'Accepted' | 'Rejected';
  reason?: string;
}): Promise<void> {
  const { actor, stockReturn, decision, reason } = params;
  if (stockReturn.approvalStatus !== 'Pending Approval') {
    throw new Error('This stock return has already been processed.');
  }

  const txRef = generateTxRef('RETA');

  try {
    await runTransaction(db, async (tx) => {
      const retRef = doc(db, 'stockReturns', stockReturn.id);
      const retSnap = await tx.get(retRef);
      if (!retSnap.exists()) throw new Error('Return record not found.');
      const currentRet = retSnap.data() as StockReturn;
      if (currentRet.approvalStatus !== 'Pending Approval') {
        throw new Error('Return already processed by another user.');
      }

      if (decision === 'Accepted') {
        const issueRef = doc(db, 'stockIssues', currentRet.issueId);
        const balRef = doc(db, 'inventoryBalances', currentRet.balanceId);
        const [issueSnap, balSnap] = await Promise.all([tx.get(issueRef), tx.get(balRef)]);
        if (!issueSnap.exists() || !balSnap.exists()) {
          throw new Error('Linked issue or balance record not found.');
        }

        const issue = issueSnap.data() as StockIssue;
        const bal = balSnap.data() as InventoryBalance;
        const newReturnedQty = round2(issue.returnedQty + currentRet.returnQty);
        if (newReturnedQty > issue.stockOutQty) {
          throw new Error('Accepted return quantity exceeds original issued quantity.');
        }

        const newAcceptedReturns = round2(bal.acceptedReturnQty + currentRet.returnQty);
        const newNetOut = round2(bal.grossStockOutQty - newAcceptedReturns);
        const newBal = round2(bal.stockInTotalQty - newNetOut);

        tx.update(issueRef, {
          returnedQty: newReturnedQty,
          stockReturnNote: truncateStr(`${newReturnedQty} ${issue.uom} returned (${currentRet.returnCondition})`, 300),
          updatedAt: serverTimestamp(),
        });

        tx.update(balRef, {
          acceptedReturnQty: newAcceptedReturns,
          netStockOutQty: Math.max(0, newNetOut),
          balanceQty: Math.max(0, newBal),
          inventoryValue: round2(Math.max(0, newBal) * bal.unitPrice),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(retRef, {
        approvalStatus: decision,
        approvedBy: truncateStr(actor.displayName || actor.email, 120),
        reason: truncateStr(reason?.trim() || currentRet.reason || `Return ${decision}`, 500),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'STOCK RETURN',
        moduleName: 'Stock Out',
        recordId: stockReturn.id,
        txRef,
        projectId: currentRet.projectId,
        projectCode: currentRet.projectCode,
        previousValues: truncateStr(JSON.stringify({ approvalStatus: 'Pending Approval' }), 3900),
        updatedValues: truncateStr(JSON.stringify({ approvalStatus: decision, returnQty: currentRet.returnQty, originalSirNo: currentRet.originalSirNo }), 3900),
        reason: reason || `Stock return ${decision}`,
        timestamp: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('already') || error.message.includes('exceeds'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `stockReturns/${stockReturn.id}`);
  }
}

export async function deleteStockReturn(actor: ActorInfo, stockReturn: StockReturn, reason: string): Promise<void> {
  const txRef = generateTxRef('RETDEL');
  try {
    await runTransaction(db, async (tx) => {
      const retRef = doc(db, 'stockReturns', stockReturn.id);
      const retSnap = await tx.get(retRef);
      if (!retSnap.exists()) throw new Error('Stock return record no longer exists.');
      const currentRet = retSnap.data() as StockReturn;

      if (currentRet.approvalStatus === 'Accepted') {
        const issueRef = doc(db, 'stockIssues', currentRet.issueId);
        const balRef = doc(db, 'inventoryBalances', currentRet.balanceId);
        const [issueSnap, balSnap] = await Promise.all([tx.get(issueRef), tx.get(balRef)]);

        if (balSnap.exists()) {
          const bal = balSnap.data() as InventoryBalance;
          if (bal.balanceQty < currentRet.returnQty) {
            throw new Error(
              `Cannot delete accepted return "${currentRet.txRef}" because returned stock (${currentRet.returnQty} ${currentRet.uom}) has already been re-issued (current balance ${bal.balanceQty} ${bal.uom}).`
            );
          }
          const newAcceptedReturns = Math.max(0, round2(bal.acceptedReturnQty - currentRet.returnQty));
          const newNetOut = round2(bal.grossStockOutQty - newAcceptedReturns);
          const newBal = round2(bal.stockInTotalQty - newNetOut);
          tx.update(balRef, {
            acceptedReturnQty: newAcceptedReturns,
            netStockOutQty: Math.max(0, newNetOut),
            balanceQty: Math.max(0, newBal),
            inventoryValue: round2(Math.max(0, newBal) * bal.unitPrice),
            updatedAt: serverTimestamp(),
          });
        }

        if (issueSnap.exists()) {
          const issue = issueSnap.data() as StockIssue;
          const newReturnedQty = Math.max(0, round2(issue.returnedQty - currentRet.returnQty));
          tx.update(issueRef, {
            returnedQty: newReturnedQty,
            stockReturnNote: newReturnedQty > 0 ? `${newReturnedQty} ${issue.uom} returned` : '',
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.delete(retRef);
      tx.set(doc(db, 'auditLogs', makeDocId('aud')), {
        ...actorAuditFields(actor),
        action: 'DELETE',
        moduleName: 'Stock Out',
        recordId: stockReturn.id,
        txRef,
        projectId: currentRet.projectId,
        projectCode: currentRet.projectCode,
        previousValues: truncateStr(
          JSON.stringify({
            originalSirNo: currentRet.originalSirNo,
            itemCode: currentRet.itemCode,
            returnQty: currentRet.returnQty,
            approvalStatus: currentRet.approvalStatus,
          }),
          3900
        ),
        updatedValues: '{}',
        reason: reason || `Deleted Stock Return record ${currentRet.txRef}`,
        timestamp: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Cannot delete') || error.message.includes('no longer exists'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `stockReturns/${stockReturn.id}`);
  }
}

// ============================================================================
// REORDER SETTINGS
// ============================================================================

export async function saveReorderLevel(params: {
  actor: ActorInfo;
  projectId: string;
  projectCode: string;
  itemCode: string;
  itemDescription: string;
  reorderLevel: number;
  previousLevel?: number;
}): Promise<void> {
  const id = makeReorderId(params.projectId, params.itemCode);
  const level = Math.max(0, round2(params.reorderLevel));
  try {
    await setDoc(doc(db, 'reorderSettings', id), {
      projectId: params.projectId,
      projectCode: truncateStr(params.projectCode, 40),
      itemCode: truncateStr(params.itemCode, 50),
      itemDescription: truncateStr(cleanItemDescription(params.itemDescription), 300),
      reorderLevel: level,
      updatedBy: params.actor.uid,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actor: params.actor,
      action: 'UPDATE',
      moduleName: 'Inventory List',
      recordId: id,
      txRef: generateTxRef('ROL'),
      projectId: params.projectId,
      projectCode: params.projectCode,
      previousValues: { reorderLevel: params.previousLevel ?? 0 },
      updatedValues: { projectCode: params.projectCode, itemCode: params.itemCode, reorderLevel: level },
      reason: 'Configured project-item Re-Order Level threshold',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `reorderSettings/${id}`);
  }
}

// ============================================================================
// USER MANAGEMENT
// ============================================================================

export async function inviteOrUpdateUserInvite(
  actor: ActorInfo,
  input: Omit<UserInvite, 'id' | 'invitedBy' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const emailLower = input.email.trim().toLowerCase();
  const id = safeEmailId(emailLower);
  const inviteRef = doc(db, 'userInvites', id);
  const payload: Record<string, unknown> = {
    email: truncateStr(emailLower, 180),
    displayName: truncateStr(input.displayName.trim(), 120),
    role: input.role,
    isActive: input.isActive,
    permissions: input.permissions.slice(0, 15),
    assignedProjects: input.assignedProjects.slice(0, 100),
    invitedBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.username?.trim()) {
    payload.username = truncateStr(input.username.trim().toLowerCase(), 60);
  }
  if (input.modulePermissions) {
    payload.modulePermissions = input.modulePermissions;
  }

  try {
    const existingSnap = await getDoc(inviteRef).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      const updatePayload: Record<string, unknown> = {
        displayName: payload.displayName,
        role: payload.role,
        isActive: payload.isActive,
        permissions: payload.permissions,
        assignedProjects: payload.assignedProjects,
        updatedAt: serverTimestamp(),
      };
      if (payload.username !== undefined) updatePayload.username = payload.username;
      if (payload.modulePermissions !== undefined) updatePayload.modulePermissions = payload.modulePermissions;
      await updateDoc(inviteRef, updatePayload);
    } else {
      await setDoc(inviteRef, payload);
    }
    await logAudit({
      actor,
      action: 'USER MANAGEMENT',
      moduleName: 'User Management',
      recordId: id,
      txRef: generateTxRef('USR'),
      previousValues: {},
      updatedValues: { email: emailLower, username: input.username || '', role: input.role, isActive: input.isActive },
      reason: 'Pre-provisioned / invited ERP user',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userInvites/${id}`);
  }
}

export async function provisionUserWithPasswordAdmin(
  actor: ActorInfo,
  input: {
    email: string;
    username?: string;
    password: string;
    displayName: string;
    role: UserProfile['role'];
    isActive: boolean;
    permissions: UserProfile['permissions'];
    modulePermissions?: UserProfile['modulePermissions'];
    assignedProjects: string[];
    mustChangePassword?: boolean;
  }
): Promise<string> {
  const emailLower = input.email.trim().toLowerCase();
  if (!emailLower || !emailLower.includes('@')) {
    throw new Error('A valid email address (or username mapped to an internal email) is required.');
  }
  if (!input.password || input.password.length < 6) {
    throw new Error('Initial password must be at least 6 characters.');
  }

  const secondaryApp = initializeApp(firebaseConfig, `UserProvisioner_${Date.now()}`);
  const secondaryAuth = getAuth(secondaryApp);
  let newUid = '';

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, emailLower, input.password);
    newUid = cred.user.uid;
    await signOut(secondaryAuth);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Email/Password Sign-In is disabled in Firebase Console. Go to Firebase Console -> Authentication -> Sign-in method -> Enable "Email/Password", then retry.'
      );
    }
    if (code === 'auth/email-already-in-use') {
      throw new Error(
        `An account for "${emailLower}" already exists in Firebase Authentication. Ask the user to sign in or use Password Reset, or invite them by email to assign their role.`
      );
    }
    throw err;
  } finally {
    try {
      await deleteApp(secondaryApp);
    } catch {
      // ignore cleanup error
    }
  }

  const profilePayload: Record<string, unknown> = {
    uid: newUid,
    email: truncateStr(emailLower, 180),
    displayName: truncateStr(input.displayName.trim(), 120),
    role: input.role,
    isActive: input.isActive,
    permissions: input.permissions.slice(0, 15),
    assignedProjects: input.assignedProjects.slice(0, 100),
    mustChangePassword: input.mustChangePassword ?? true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.username?.trim()) {
    profilePayload.username = truncateStr(input.username.trim().toLowerCase(), 60);
  }
  if (input.modulePermissions) {
    profilePayload.modulePermissions = input.modulePermissions;
  }

  try {
    await setDoc(doc(db, 'users', newUid), profilePayload);
    await syncUserToLoginDirectory({
      uid: newUid,
      email: emailLower,
      username: input.username,
      isActive: input.isActive,
    });
    await logAudit({
      actor,
      action: 'USER MANAGEMENT',
      moduleName: 'User Management',
      recordId: newUid,
      txRef: generateTxRef('USRADD'),
      previousValues: {},
      updatedValues: {
        email: emailLower,
        username: input.username || '',
        role: input.role,
        isActive: input.isActive,
      },
      reason: `Provisioned password-enabled ERP user account for ${input.displayName.trim()}`,
    });
    return newUid;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${newUid}`);
  }
}

export async function updateUserProfileAdmin(
  actor: ActorInfo,
  targetUser: UserProfile,
  updates: Pick<UserProfile, 'displayName' | 'role' | 'isActive' | 'permissions' | 'assignedProjects'> & {
    username?: string;
    modulePermissions?: UserProfile['modulePermissions'];
    mustChangePassword?: boolean;
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    displayName: truncateStr(updates.displayName.trim(), 120),
    role: updates.role,
    isActive: updates.isActive,
    permissions: updates.permissions.slice(0, 15),
    assignedProjects: updates.assignedProjects.slice(0, 100),
    updatedAt: serverTimestamp(),
  };
  if (updates.username !== undefined) {
    payload.username = truncateStr(updates.username.trim().toLowerCase(), 60);
  }
  if (updates.modulePermissions !== undefined) {
    payload.modulePermissions = updates.modulePermissions;
  }
  if (updates.mustChangePassword !== undefined) {
    payload.mustChangePassword = updates.mustChangePassword;
  }

  try {
    await updateDoc(doc(db, 'users', targetUser.uid), payload);
    await syncUserToLoginDirectory({
      uid: targetUser.uid,
      email: targetUser.email,
      username: updates.username !== undefined ? updates.username : targetUser.username,
      isActive: updates.isActive,
    });
    await logAudit({
      actor,
      action: 'USER MANAGEMENT',
      moduleName: 'User Management',
      recordId: targetUser.uid,
      txRef: generateTxRef('USR'),
      previousValues: { role: targetUser.role, isActive: targetUser.isActive, permissions: targetUser.permissions },
      updatedValues: { role: updates.role, isActive: updates.isActive, permissions: updates.permissions },
      reason: `Updated user access & permissions for ${targetUser.email}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function deleteUserProfileAdmin(actor: ActorInfo, targetUser: UserProfile, reason?: string): Promise<void> {
  if (targetUser.uid === actor.uid) {
    throw new Error('You cannot delete your own active profile.');
  }
  try {
    await deleteDoc(doc(db, 'users', targetUser.uid));
    const dirKeys = collectLoginDirectoryKeys(targetUser);
    for (const key of dirKeys) {
      try {
        await deleteDoc(doc(db, 'loginDirectory', key));
      } catch {
        // Non-blocking cleanup
      }
    }
    await logAudit({
      actor,
      action: 'USER MANAGEMENT',
      moduleName: 'User Management',
      recordId: targetUser.uid,
      txRef: generateTxRef('USRDEL'),
      previousValues: { email: targetUser.email, role: targetUser.role, displayName: targetUser.displayName },
      updatedValues: {},
      reason: reason || `Removed ERP access profile for ${targetUser.email}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${targetUser.uid}`);
  }
}

export async function deleteUserInvite(actor: ActorInfo, invite: UserInvite): Promise<void> {
  try {
    await deleteDoc(doc(db, 'userInvites', invite.id));
    await logAudit({
      actor,
      action: 'USER MANAGEMENT',
      moduleName: 'User Management',
      recordId: invite.id,
      txRef: generateTxRef('USR'),
      previousValues: { email: invite.email, role: invite.role },
      updatedValues: {},
      reason: 'Removed pending user invite',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `userInvites/${invite.id}`);
  }
}

function collectLoginDirectoryKeys(user: Pick<UserProfile, 'email' | 'username'>): string[] {
  const keys = new Set<string>();
  const emailLower = (user.email || '').trim().toLowerCase();
  if (emailLower) {
    const emailKey = safeEmailId(emailLower);
    if (emailKey) keys.add(emailKey);
    if (emailLower.endsWith('@nexusbuild.erp')) {
      const localPart = safeEmailId(emailLower.split('@')[0]);
      if (localPart) keys.add(localPart);
    }
  }
  const uname = (user.username || '').trim().toLowerCase();
  if (uname) {
    const uKey = safeEmailId(uname);
    if (uKey) keys.add(uKey);
  }
  return Array.from(keys);
}

const loginDirectorySyncCache = new Map<string, string>();
let loginDirectoryWarmLoaded = false;

export async function syncUserToLoginDirectory(
  user: Pick<UserProfile, 'uid' | 'email' | 'username' | 'isActive'>
): Promise<void> {
  const keys = collectLoginDirectoryKeys(user);
  if (!user.uid || keys.length === 0) return;
  const emailLower = (user.email || '').trim().toLowerCase();
  const hasExternalEmail = Boolean(emailLower && !emailLower.endsWith('@nexusbuild.erp'));
  const sig = `${user.uid}|${Boolean(user.isActive)}|${hasExternalEmail}`;

  await Promise.all(
    keys.map(async (key) => {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key)) return;
      if (loginDirectorySyncCache.get(key) === sig) return;
      try {
        await setDoc(doc(db, 'loginDirectory', key), {
          uid: user.uid,
          isActive: Boolean(user.isActive),
          hasExternalEmail,
          updatedAt: serverTimestamp(),
        });
        loginDirectorySyncCache.set(key, sig);
      } catch {
        // Non-blocking directory sync
      }
    })
  );
}

export async function syncAllUsersToLoginDirectory(users: UserProfile[]): Promise<void> {
  if (!loginDirectoryWarmLoaded) {
    loginDirectoryWarmLoaded = true;
    try {
      const snap = await getDocs(query(collection(db, 'loginDirectory'), limit(250)));
      snap.forEach((d) => {
        const data = d.data() as { uid?: string; isActive?: boolean; hasExternalEmail?: boolean };
        if (data.uid) {
          loginDirectorySyncCache.set(
            d.id,
            `${data.uid}|${Boolean(data.isActive)}|${Boolean(data.hasExternalEmail)}`
          );
        }
      });
    } catch {
      // Proceed cleanly even if directory warm-read fails
    }
  }

  const changedUsers = users.filter((u) => {
    const keys = collectLoginDirectoryKeys(u);
    const emailLower = (u.email || '').trim().toLowerCase();
    const hasExternalEmail = Boolean(emailLower && !emailLower.endsWith('@nexusbuild.erp'));
    const sig = `${u.uid}|${Boolean(u.isActive)}|${hasExternalEmail}`;
    return keys.some((k) => loginDirectorySyncCache.get(k) !== sig);
  });

  if (changedUsers.length === 0) return;
  await Promise.all(changedUsers.map((u) => syncUserToLoginDirectory(u)));
}

export async function submitPasswordResetNotification(
  rawLoginId: string,
  note?: string
): Promise<{ loginId: string; requestId: string }> {
  const cleanLoginId = rawLoginId.trim();
  if (!cleanLoginId) {
    throw new Error('Enter your Login ID provided by your Super Admin.');
  }
  const loginKey = safeEmailId(cleanLoginId);
  if (!loginKey || !/^[a-zA-Z0-9_-]{1,128}$/.test(loginKey)) {
    throw new Error('Enter a valid Login ID (letters, numbers, dots, underscores, or email).');
  }

  const dirRef = doc(db, 'loginDirectory', loginKey);
  const dirSnap = await getDocFromServer(dirRef).catch(() => getDoc(dirRef));
  if (!dirSnap.exists()) {
    throw new Error(
      `Login ID "${cleanLoginId}" was not found. Enter the exact Login ID provided by your Super Admin.`
    );
  }
  const dirData = dirSnap.data() as { isActive?: boolean };
  if (dirData.isActive !== true) {
    throw new Error(
      `Account "${cleanLoginId}" is currently inactive. Contact your Super Admin directly.`
    );
  }

  const requestId = makeDocId('pwdreq');
  const payload: Record<string, unknown> = {
    loginId: truncateStr(cleanLoginId, 180),
    loginKey,
    status: 'Pending',
    requestedAt: serverTimestamp(),
  };
  if (note?.trim()) {
    payload.note = truncateStr(note.trim(), 300);
  }

  try {
    await setDoc(doc(db, 'passwordResetRequests', requestId), payload);
    return { loginId: cleanLoginId, requestId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `passwordResetRequests/${requestId}`);
  }
}

export async function updatePasswordResetRequestStatus(
  actor: ActorInfo,
  requestId: string,
  status: PasswordResetRequestStatus,
  note?: string
): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      status,
      resolvedAt: serverTimestamp(),
      resolvedBy: actor.uid,
      resolvedByName: truncateStr(actor.displayName || actor.email, 120),
    };
    if (note !== undefined) {
      payload.note = truncateStr(note.trim(), 300);
    }
    await updateDoc(doc(db, 'passwordResetRequests', requestId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `passwordResetRequests/${requestId}`);
  }
}

export async function deletePasswordResetRequest(requestId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'passwordResetRequests', requestId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `passwordResetRequests/${requestId}`);
  }
}

// ============================================================================
// BULK IMPORT (EXCEL / CSV) WITH DUPLICATE DETECTION
// ============================================================================

export async function bulkImportStockUpdates(params: {
  actor: ActorInfo;
  rows: Record<string, unknown>[];
  projects: Project[];
  existingItems: StockItem[];
  existingPOs: PurchaseOrderLine[];
  defaultVatPercent: number;
  startPoSerial: number;
  startRecSerial: number;
}): Promise<{ imported: number; skippedDuplicates: number; errors: string[] }> {
  const { actor, rows, projects, existingItems, existingPOs, defaultVatPercent, startRecSerial } = params;
  let imported = 0;
  let skippedDuplicates = 0;
  const errors: string[] = [];
  const localMaxByProjectId = new Map<string, number>();
  for (const p of existingPOs) {
    const cur = localMaxByProjectId.get(p.projectId) || 0;
    const s = Number(p.serialNo) || 0;
    if (s > cur) localMaxByProjectId.set(p.projectId, s);
  }
  let recSerial = startRecSerial;

  const projectByCode = new Map(projects.map((p) => [p.projectCode.toUpperCase(), p]));
  const knownItemCodes = new Set(existingItems.map((i) => i.itemCode.toUpperCase()));
  const knownPoItemPairs = new Set(existingPOs.map((po) => `${po.projectCode.toUpperCase()}__${po.poNumber.toUpperCase()}__${po.itemCode.toUpperCase()}`));

  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    const rowNum = idx + 2;
    const projectCode = String(r['Project Code'] || '').trim().toUpperCase();
    const project = projectByCode.get(projectCode);
    if (!project) {
      errors.push(`Row ${rowNum}: Unknown Project Code "${projectCode}".`);
      continue;
    }

    const itemDesc = cleanItemDescription(String(r['Item Description'] || ''));
    const poNumber = String(r['Purchase Order No.'] || '').trim();
    if (!itemDesc || !poNumber) {
      errors.push(`Row ${rowNum}: Missing Item Description or Purchase Order No.`);
      continue;
    }

    let itemCode = String(r['Item Code'] || '').trim().toUpperCase();
    if (!itemCode) {
      itemCode = generateNextItemCode(Array.from(knownItemCodes));
    }

    const dupKey = `${projectCode}__${poNumber.toUpperCase()}__${itemCode}`;
    if (knownPoItemPairs.has(dupKey)) {
      skippedDuplicates++;
      continue;
    }

    const dept = String(r['Department'] || 'HVAC').trim();
    const mfg = String(r['Manufacturer'] || 'Generic').trim();
    const sys = String(r['Materials Relevant System'] || 'General MEP').trim();
    const uom = String(r['UOM'] || 'PCS').trim();
    const unitPrice = Number(r['Unit Price']) || 0;
    const poOrderQty = Number(r['PO Order Quantity']) || 0;
    const stockInQty = Number(r['Stock IN Quantity']) || 0;

    if (poOrderQty <= 0) {
      errors.push(`Row ${rowNum}: PO Order Quantity must be > 0.`);
      continue;
    }

    if (!knownItemCodes.has(itemCode)) {
      knownItemCodes.add(itemCode);
      await createStockItem(actor, {
        itemCode,
        itemDescription: itemDesc,
        department: dept,
        manufacturer: mfg,
        relevantSystem: sys,
        uom,
        defaultReorderLevel: 10,
        projectId: project.id,
      });
    }

    const currentProjMax = localMaxByProjectId.get(project.id) || 0;
    const poRes = await createPurchaseOrderAndOptionalReceipt(
      actor,
      {
        localMaxSerial: currentProjMax,
        projectId: project.id,
        projectCode: project.projectCode,
        itemCode,
        itemDescription: itemDesc,
        department: dept,
        manufacturer: mfg,
        relevantSystem: sys,
        msrNo: String(r['MSR.NO'] || `MSR-${rowNum}`).trim(),
        poDate: parseDateInputToISO(r['Purchase Order Date'] as string | number) || getTodayISO(),
        poNumber,
        supplierName: String(r['Supplier Name'] || 'Approved Supplier').trim(),
        uom,
        unitPrice,
        poOrderQty,
        vatRate: defaultVatPercent,
        initialStockInQty: stockInQty,
        dnNumber: String(r['DN Number'] || '').trim(),
        receivedDate: parseDateInputToISO(r['Received Date'] as string | number),
        expiryDate: parseDateInputToISO(r['Product Expiry Date'] as string | number),
        remarks: String(r['Remarks'] || 'Bulk Excel/CSV Import').trim(),
        confirmReceiptNow: stockInQty > 0,
      },
      recSerial
    );
    localMaxByProjectId.set(project.id, Math.max(currentProjMax, poRes.assignedSerialNo));
    if (stockInQty > 0) recSerial++;
    knownPoItemPairs.add(dupKey);
    imported++;
  }

  return { imported, skippedDuplicates, errors };
}

// ============================================================================
// OPTIONAL SAMPLE MEP PROJECT SEEDER (ADMIN-TRIGGERED FOR QUICK TESTING)
// ============================================================================

export async function seedSampleMepOperationalData(actor: ActorInfo): Promise<void> {
  const existingProjects = await getDocs(collection(db, 'projects'));
  if (!existingProjects.empty) {
    throw new Error('Projects already exist in Firestore. Sample seeding is intended for empty workspaces.');
  }

  const batch = writeBatch(db);
  const prj1Id = 'prj_riyadh_hosp_01';
  const prj2Id = 'prj_jeddah_tower_02';

  batch.set(doc(db, 'projects', prj1Id), {
    projectCode: 'PRJ-MEP-01',
    projectName: 'King Fahad Medical Complex — MEP Package',
    location: 'Riyadh',
    clientName: 'Ministry of Health',
    projectManager: 'Eng. Tariq Al-Mansoor',
    status: 'Active',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'projects', prj2Id), {
    projectCode: 'PRJ-MEP-02',
    projectName: 'Red Sea Commercial Tower — HVAC & Fire',
    location: 'Jeddah',
    clientName: 'Red Sea Developments',
    projectManager: 'Eng. Sarah Al-Harbi',
    status: 'Active',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const items = [
    { id: 'itm_MAT-0001', itemCode: 'MAT-0001', itemDescription: 'Copper Pipe Type L 28mm (5.8m)', department: 'HVAC', manufacturer: 'Mueller Industries', relevantSystem: 'Chilled Water System', uom: 'PCS', defaultReorderLevel: 40 },
    { id: 'itm_MAT-0002', itemCode: 'MAT-0002', itemDescription: 'XLPE Armored Power Cable 4C x 16mm²', department: 'Electrical', manufacturer: 'Ducab', relevantSystem: 'Main LV Distribution', uom: 'MTR', defaultReorderLevel: 150 },
    { id: 'itm_MAT-0003', itemCode: 'MAT-0003', itemDescription: 'UL Listed Grooved Butterfly Valve DN100', department: 'Fire Fighting', manufacturer: 'Victaulic', relevantSystem: 'Fire Sprinkler Network', uom: 'PCS', defaultReorderLevel: 10 },
    { id: 'itm_MAT-0004', itemCode: 'MAT-0004', itemDescription: 'Firestop Intumescent Sealant Cartridge 310ml', department: 'Fire Fighting', manufacturer: 'Hilti', relevantSystem: 'Fire Barrier Sealing', uom: 'PCS', defaultReorderLevel: 25 },
  ];

  for (const itm of items) {
    batch.set(doc(db, 'stockItems', itm.id), {
      ...itm,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await batch.commit();

  // Create real POs + Receipts + an Issue via transactional functions so all balances & audits are 100% consistent
  await createPurchaseOrderAndOptionalReceipt(
    actor,
    {
      serialNo: 1,
      projectId: prj1Id,
      projectCode: 'PRJ-MEP-01',
      itemCode: 'MAT-0001',
      itemDescription: 'Copper Pipe Type L 28mm (5.8m)',
      department: 'HVAC',
      manufacturer: 'Mueller Industries',
      relevantSystem: 'Chilled Water System',
      msrNo: 'MSR-2026-011',
      poDate: '2026-10-12',
      poNumber: 'PO-2026-1001',
      supplierName: 'Gulf MEP Supplies Co.',
      uom: 'PCS',
      unitPrice: 145,
      poOrderQty: 120,
      vatRate: 15,
      initialStockInQty: 80,
      dnNumber: 'DN-44012',
      receivedDate: '2026-10-20',
      remarks: 'Partial delivery #1 stored at Zone A',
      confirmReceiptNow: true,
    },
    1
  );

  await createPurchaseOrderAndOptionalReceipt(
    actor,
    {
      serialNo: 2,
      projectId: prj1Id,
      projectCode: 'PRJ-MEP-01',
      itemCode: 'MAT-0002',
      itemDescription: 'XLPE Armored Power Cable 4C x 16mm²',
      department: 'Electrical',
      manufacturer: 'Ducab',
      relevantSystem: 'Main LV Distribution',
      msrNo: 'MSR-2026-014',
      poDate: '2026-11-02',
      poNumber: 'PO-2026-1002',
      supplierName: 'Arabian Industrial Distributors',
      uom: 'MTR',
      unitPrice: 38.5,
      poOrderQty: 500,
      vatRate: 15,
      initialStockInQty: 500,
      dnNumber: 'DN-44098',
      receivedDate: '2026-11-10',
      remarks: 'Full drum delivery verified',
      confirmReceiptNow: true,
    },
    2
  );

  await createPurchaseOrderAndOptionalReceipt(
    actor,
    {
      serialNo: 3,
      projectId: prj2Id,
      projectCode: 'PRJ-MEP-02',
      itemCode: 'MAT-0004',
      itemDescription: 'Firestop Intumescent Sealant Cartridge 310ml',
      department: 'Fire Fighting',
      manufacturer: 'Hilti',
      relevantSystem: 'Fire Barrier Sealing',
      msrNo: 'MSR-2026-022',
      poDate: '2026-11-12',
      poNumber: 'PO-2026-2001',
      supplierName: 'Modern Electro-Mech Co.',
      uom: 'PCS',
      unitPrice: 64,
      poOrderQty: 60,
      vatRate: 15,
      initialStockInQty: 20,
      dnNumber: 'DN-51200',
      receivedDate: '2026-11-18',
      expiryDate: '2026-12-10',
      remarks: 'Near expiry chemical batch - prioritize issue',
      confirmReceiptNow: true,
    },
    3
  );

  await createPurchaseOrderAndOptionalReceipt(
    actor,
    {
      serialNo: 4,
      projectId: prj2Id,
      projectCode: 'PRJ-MEP-02',
      itemCode: 'MAT-0003',
      itemDescription: 'UL Listed Grooved Butterfly Valve DN100',
      department: 'Fire Fighting',
      manufacturer: 'Victaulic',
      relevantSystem: 'Fire Sprinkler Network',
      msrNo: 'MSR-2026-025',
      poDate: '2026-11-22',
      poNumber: 'PO-2026-2002',
      supplierName: 'Al-Futtaim Engineering Trading',
      uom: 'PCS',
      unitPrice: 480,
      poOrderQty: 24,
      vatRate: 15,
      initialStockInQty: 0,
      confirmReceiptNow: false,
      remarks: 'Awaiting customs clearance',
    },
    4
  );

  const balId1 = makeBalanceId(prj1Id, 'MAT-0001', 'PO-2026-1001', 145);
  await createStockIssue(actor, {
    serialNo: 1,
    balanceId: balId1,
    projectId: prj1Id,
    projectCode: 'PRJ-MEP-01',
    issueDate: '2026-11-24',
    sirNo: 'SIR-2026-001',
    issuedToLocation: 'Building B - Basement Chiller Plant',
    requestedBy: 'Foreman Khalid',
    stockOutQty: 45,
    stockReturnNote: 'Active installation',
  });
}

// ============================================================================
// CLOUD DOCUMENT MANAGEMENT & VERSION HISTORY (FIRESTORE CHUNKED CLOUD STORE)
// ============================================================================

const FIRESTORE_DOC_CHUNK_BYTES = 620 * 1024; // 620 KB raw -> ~827 KB base64 (< 900k rule & 1 MiB limit, fewer chunks)
const FIRESTORE_CHUNKS_PER_BATCH = 2; // ~1.65 MB per commit batch to avoid 40% network stalls & burst quota limits
const FIRESTORE_COMMIT_TIMEOUT_MS = 45000;

export interface DocumentUploadProgressInfo {
  stage:
    | CompressionStage
    | 'DEDUPLICATING'
    | 'UPLOADING'
    | 'VERIFYING_STORAGE'
    | 'SAVING_METADATA'
    | 'COMPLETED';
  percent: number;
  message: string;
  originalSize?: number;
  optimizedSize?: number;
  spaceSavedBytes?: number;
  compressionPercent?: number;
  compressionStatus?: ErpDocument['compressionStatus'];
  compressionMethod?: string;
}

function withUploadTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const sliceSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const chunk = bytes.subarray(i, Math.min(i + sliceSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function extractFirestoreStorageDocId(storagePath?: string, fallbackDocId?: string): string {
  if (storagePath && storagePath.startsWith('firestore://documents/')) {
    const rest = storagePath.slice('firestore://documents/'.length).split('/')[0];
    if (rest) return rest;
  }
  return fallbackDocId || '';
}

export async function logFailedDocumentUpload(params: {
  actor: ActorInfo;
  fileName: string;
  fileSize: number;
  projectId: string;
  projectCode: string;
  category: DocumentCategory;
  reason: string;
}): Promise<void> {
  try {
    await logAudit({
      actor: params.actor,
      action: 'DOCUMENT UPLOAD FAILED',
      moduleName: 'Document Center',
      recordId: sanitizeDocId(`fail_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
      txRef: generateTxRef('DOCERR'),
      projectId: params.projectId,
      projectCode: params.projectCode,
      previousValues: {},
      updatedValues: {
        fileName: truncateStr(params.fileName, 255),
        fileSize: Math.max(0, Number(params.fileSize) || 0),
        category: params.category,
      },
      documentRef: `${params.projectCode}/${params.fileName}`,
      reason: truncateStr(params.reason || 'Document upload failed', 500),
    });
  } catch {
    // Non-blocking audit log on upload failure
  }
}

export async function uploadErpDocument(
  actor: ActorInfo,
  params: {
    file: File;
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
    inventoryItemId?: string;
    recordId?: string;
    notes?: string;
    allowReplace?: boolean;
    attachmentMode?: 'additional' | 'replace';
    replaceTargetDocId?: string;
    allowDuplicateHashAcrossRefs?: boolean;
  },
  onProgress?: (percent: number) => void,
  onStatusChange?: (info: DocumentUploadProgressInfo) => void
): Promise<ErpDocument> {
  const {
    file,
    category,
    projectId,
    projectCode,
    projectName,
    poNumber,
    dnNumber,
    sirNumber,
    itemCode,
    itemDescription,
    supplierName,
    inventoryItemId,
    recordId,
    notes,
    allowReplace = true,
    attachmentMode = 'additional',
    replaceTargetDocId,
    allowDuplicateHashAcrossRefs = true,
  } = params;

  const emitProgress = (info: DocumentUploadProgressInfo) => {
    onProgress?.(info.percent);
    onStatusChange?.(info);
  };

  if (!projectId || !projectCode.trim()) {
    throw new Error('Select a valid Project before uploading a document.');
  }

  const uploaderUid = auth.currentUser?.uid || actor.uid;
  const isReplacing = attachmentMode === 'replace' || Boolean(replaceTargetDocId);
  if (isReplacing && !allowReplace && actor.role !== 'SUPER_ADMIN') {
    throw new Error('Only Administrators or Super Administrators can replace existing document attachments.');
  }

  let optimization: DocumentOptimizationResult;
  try {
    emitProgress({
      stage: 'VALIDATING',
      percent: 4,
      message: `Validating ${file?.name || 'selected file'} (max 25 MB)...`,
      originalSize: file?.size || 0,
    });

    optimization = await optimizeFileForUpload(file, (stage, detail) => {
      const stagePct =
        stage === 'VALIDATING'
          ? 6
          : stage === 'IDENTIFYING'
          ? 10
          : stage === 'HASHING'
          ? 14
          : stage === 'COMPRESSING'
          ? 22
          : 30;
      emitProgress({
        stage,
        percent: stagePct,
        message: detail,
        originalSize: file.size,
      });
    });

    emitProgress({
      stage: 'DEDUPLICATING',
      percent: 34,
      message: `Optimized (${optimization.compressionPercent}% saved). Checking duplicates & version history...`,
      originalSize: optimization.originalSize,
      optimizedSize: optimization.optimizedSize,
      spaceSavedBytes: optimization.spaceSavedBytes,
      compressionPercent: optimization.compressionPercent,
      compressionStatus: optimization.compressionStatus,
      compressionMethod: optimization.compressionMethod,
    });

    // Query existing project documents in scope for version tracking, duplicate prevention, and hash deduplication
    const existingDocsSnap = await withUploadTimeout(
      getDocs(query(collection(db, 'documents'), where('projectId', '==', projectId))),
      15000,
      'Timed out checking existing documents in Firestore. Check your connection and click Retry.'
    );

    const matchingPrevious: { id: string; documentId?: string; version: number; isCurrent: boolean; fileName: string }[] = [];
    let targetDocData: { id: string; documentId?: string; version: number; isCurrent: boolean; fileName: string } | null = null;
    let duplicateInSameRef = null as ErpDocument | null;
    let deduplicationSource = null as ErpDocument | null;

    const normPo = (poNumber || '').trim().toUpperCase();
    const normDn = (dnNumber || '').trim().toUpperCase();
    const normSir = (sirNumber || '').trim().toUpperCase();
    const normRec = (recordId || '').trim();
    const normFile = file.name.trim().toLowerCase();

    existingDocsSnap.forEach((d) => {
      const data = { id: d.id, ...(d.data() as Omit<ErpDocument, 'id'>) };
      const isIncompleteStagedDoc =
        data.storageMode === 'FIRESTORE' &&
        (data.chunkCount ?? 0) === 0 &&
        data.isCurrent === false &&
        !data.deduplicatedFromDocId;
      if (isIncompleteStagedDoc) return;

      if (replaceTargetDocId && d.id === replaceTargetDocId) {
        targetDocData = {
          id: d.id,
          documentId: data.documentId,
          version: data.version || 1,
          isCurrent: Boolean(data.isCurrent),
          fileName: data.originalFileName,
        };
      }

      const sameCategory =
        data.category === category ||
        (category === 'PURCHASE_ORDER' && data.category === 'PO_DOCUMENT') ||
        (category === 'OTHER' && data.category === 'OTHER_DOCUMENT');

      const sameRef =
        sameCategory &&
        ((category === 'PURCHASE_ORDER' && normPo && (data.poNumber || '').trim().toUpperCase() === normPo) ||
          (category === 'DELIVERY_NOTE' && normDn && (data.dnNumber || '').trim().toUpperCase() === normDn) ||
          (category === 'STOCK_ISSUE' && normSir && (data.sirNumber || '').trim().toUpperCase() === normSir) ||
          ((category === 'MTC' || category === 'SUPPLIER_VAT_INVOICE') &&
            ((normPo && (data.poNumber || '').trim().toUpperCase() === normPo) ||
              (normDn && (data.dnNumber || '').trim().toUpperCase() === normDn))) ||
          (normRec && (data.recordId || '').trim() === normRec));

      if (sameRef) {
        matchingPrevious.push({
          id: d.id,
          documentId: data.documentId,
          version: data.version || 1,
          isCurrent: Boolean(data.isCurrent),
          fileName: data.originalFileName,
        });
      }

      const hashMatches =
        (data.originalSha256 && data.originalSha256 === optimization.originalSha256) ||
        (data.optimizedSha256 && data.optimizedSha256 === optimization.optimizedSha256);

      if (hashMatches) {
        const sameNoRefFile =
          !normPo &&
          !normDn &&
          !normSir &&
          !normRec &&
          sameCategory &&
          (data.originalFileName || '').trim().toLowerCase() === normFile;

        if (!isReplacing && data.isCurrent && (sameRef || sameNoRefFile)) {
          duplicateInSameRef = data;
        }
        if (
          !deduplicationSource &&
          data.storageMode === 'FIRESTORE' &&
          (data.chunkCount || 0) > 0 &&
          extractFirestoreStorageDocId(data.storagePath, data.id) === data.id
        ) {
          deduplicationSource = data;
        }
      }
    });

    if (duplicateInSameRef) {
      const dup = duplicateInSameRef as ErpDocument;
      throw new Error(
        `Duplicate upload prevented: "${file.name}" is identical to existing document "${dup.originalFileName}" (v${dup.version}). No duplicate file was created.`
      );
    }
    if (!isReplacing && deduplicationSource && !allowDuplicateHashAcrossRefs) {
      const dup = deduplicationSource as ErpDocument;
      throw new Error(
        `Duplicate file detected: "${file.name}" already exists in this project as "${dup.originalFileName}".`
      );
    }

    const docId = makeDocId('doc');
    let nextVersion = 1;
    let logicalDocId = docId;
    let previousDocId = '';
    const docsToArchive: { id: string; fileName: string }[] = [];

    if (isReplacing) {
      if (targetDocData) {
        const target = targetDocData as { id: string; documentId?: string; version: number; isCurrent: boolean; fileName: string };
        nextVersion = target.version + 1;
        logicalDocId = target.documentId || target.id;
        previousDocId = target.id;
        if (target.isCurrent) {
          docsToArchive.push({ id: target.id, fileName: target.fileName });
        }
      } else {
        const maxVersion = matchingPrevious.reduce((m, item) => Math.max(m, item.version), 0);
        nextVersion = maxVersion + 1;
        const firstPrev = matchingPrevious[0];
        if (firstPrev) {
          logicalDocId = firstPrev.documentId || firstPrev.id;
          previousDocId = firstPrev.id;
        }
        matchingPrevious.forEach((prev) => {
          if (prev.isCurrent) {
            docsToArchive.push({ id: prev.id, fileName: prev.fileName });
          }
        });
      }
    }

    const allBytes = optimization.optimizedBytes;
    const chunks: { index: number; b64: string; byteLength: number }[] = [];

    // Deduplicate storage chunks if identical optimized payload already exists in the same project
    const canDeduplicateStorage = Boolean(
      deduplicationSource &&
        deduplicationSource.optimizedSha256 === optimization.optimizedSha256
    );
    const dedupDoc = canDeduplicateStorage ? deduplicationSource : null;

    if (!dedupDoc) {
      for (let offset = 0, idx = 0; offset < allBytes.length; offset += FIRESTORE_DOC_CHUNK_BYTES, idx++) {
        const end = Math.min(offset + FIRESTORE_DOC_CHUNK_BYTES, allBytes.length);
        const slice = allBytes.subarray(offset, end);
        chunks.push({
          index: idx,
          b64: uint8ArrayToBase64(slice),
          byteLength: slice.byteLength,
        });
      }

      if (chunks.length === 0) {
        throw new Error(`"${file.name}" has no readable content after optimization.`);
      }
      if (chunks.length >= 100) {
        throw new Error('Optimized file still exceeds cloud database chunk limit (25 MB).');
      }
    }

    const finalChunkCount = dedupDoc ? (dedupDoc.chunkCount || 1) : chunks.length;
    const finalStorageFileId = dedupDoc ? (dedupDoc.storageFileId || dedupDoc.id) : docId;
    const finalStoragePath = dedupDoc ? dedupDoc.storagePath : `firestore://documents/${docId}`;
    const finalDownloadUrl = finalStoragePath;
    const uploaderName = truncateStr(actor.displayName || actor.email || 'Authorized User', 120);
    const cleanDesc = cleanItemDescription(itemDescription);

    const resolvedInventoryItemId =
      inventoryItemId?.trim() ||
      (itemCode?.trim() ? sanitizeDocId(`itm_${itemCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-')}`) : '');

    const docPayload: Record<string, unknown> = {
      documentId: logicalDocId,
      category,
      projectId,
      projectCode: truncateStr(projectCode.trim(), 40),
      ...(projectName?.trim() ? { projectName: truncateStr(projectName.trim(), 160) } : {}),
      poNumber: truncateStr(poNumber?.trim() || '', 60),
      dnNumber: truncateStr(dnNumber?.trim() || '', 60),
      sirNumber: truncateStr(sirNumber?.trim() || '', 60),
      itemCode: truncateStr(itemCode?.trim() || '', 50),
      itemDescription: truncateStr(cleanDesc, 300),
      supplierName: truncateStr(supplierName?.trim() || '', 160),
      ...(resolvedInventoryItemId ? { inventoryItemId: truncateStr(resolvedInventoryItemId, 128) } : {}),
      recordId: truncateStr(recordId?.trim() || '', 128),
      originalFileName: truncateStr(optimization.originalFileName, 255),
      storedFileName: truncateStr(optimization.storedFileName, 255),
      storageFileId: truncateStr(finalStorageFileId, 128),
      storagePath: finalStoragePath,
      downloadUrl: finalDownloadUrl,
      fileType: truncateStr(optimization.storedFileType, 160),
      originalFileType: truncateStr(optimization.originalFileType, 160),
      fileSize: optimization.optimizedSize,
      originalFileSize: optimization.originalSize,
      compressedFileSize: optimization.optimizedSize,
      spaceSavedBytes: optimization.spaceSavedBytes,
      compressionStatus: optimization.compressionStatus,
      compressionPercent: optimization.compressionPercent,
      compressionMethod: truncateStr(
        dedupDoc
          ? `${optimization.compressionMethod} + Deduplicated storage`
          : optimization.compressionMethod,
        200
      ),
      originalSha256: optimization.originalSha256,
      optimizedSha256: optimization.optimizedSha256,
      isOptimized: optimization.isOptimized,
      ...(previousDocId ? { previousDocId: truncateStr(previousDocId, 128) } : {}),
      ...(dedupDoc ? { deduplicatedFromDocId: truncateStr(dedupDoc.id, 128) } : {}),
      storageMode: 'FIRESTORE',
      chunkCount: finalChunkCount,
      version: nextVersion,
      isCurrent: true,
      uploadedBy: uploaderUid,
      uploadedByName: uploaderName,
      uploadedAt: serverTimestamp(),
      notes: truncateStr(notes?.trim() || '', 500),
    };

    emitProgress({
      stage: 'UPLOADING',
      percent: 40,
      message: dedupDoc
        ? 'Linking deduplicated storage & saving metadata...'
        : `Uploading ${chunks.length} optimized chunk(s) to permanent storage...`,
      originalSize: optimization.originalSize,
      optimizedSize: optimization.optimizedSize,
      spaceSavedBytes: optimization.spaceSavedBytes,
      compressionPercent: optimization.compressionPercent,
      compressionStatus: optimization.compressionStatus,
      compressionMethod: String(docPayload.compressionMethod),
    });

    const createdChunkIds: string[] = [];
    const docRef = doc(db, 'documents', docId);
    const stagingBatch = writeBatch(db);
    // Stage parent doc with chunkCount: 0 and isCurrent: false until ALL chunks upload & verify,
    // so interrupted/quota-failed uploads never overwrite existing versions or leave broken 1/4 records.
    stagingBatch.set(docRef, {
      ...docPayload,
      chunkCount: dedupDoc ? finalChunkCount : 0,
      isCurrent: dedupDoc ? true : false,
    });

    if (dedupDoc) {
      for (const prev of docsToArchive) {
        stagingBatch.update(doc(db, 'documents', prev.id), { isCurrent: false });
      }
    }

    const commitWithSingleRetry = async (fn: () => Promise<unknown>, timeoutMsg: string) => {
      try {
        await withUploadTimeout(fn(), FIRESTORE_COMMIT_TIMEOUT_MS, timeoutMsg);
      } catch (firstErr) {
        if (isQuotaExceededError(firstErr)) throw firstErr;
        const msg = firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
        const transient = msg.includes('timed out') || msg.includes('unavailable') || msg.includes('deadline');
        if (!transient) throw firstErr;
        await new Promise((r) => setTimeout(r, 900));
        await withUploadTimeout(fn(), FIRESTORE_COMMIT_TIMEOUT_MS, timeoutMsg);
      }
    };

    try {
      await commitWithSingleRetry(
        () => stagingBatch.commit(),
        `Upload timed out while preparing "${file.name}" in storage. Click Retry to try again.`
      );

      if (!dedupDoc) {
        for (let i = 0; i < chunks.length; i += FIRESTORE_CHUNKS_PER_BATCH) {
          const subBatch = writeBatch(db);
          const slice = chunks.slice(i, i + FIRESTORE_CHUNKS_PER_BATCH);
          for (const c of slice) {
            const cId = `chunk_${String(c.index).padStart(4, '0')}`;
            subBatch.set(doc(db, 'documents', docId, 'chunks', cId), {
              documentId: docId,
              chunkIndex: c.index,
              data: c.b64,
              byteLength: c.byteLength,
              uploadedBy: uploaderUid,
              uploadedAt: serverTimestamp(),
            });
            createdChunkIds.push(cId);
          }
          await commitWithSingleRetry(
            () => subBatch.commit(),
            `Upload timed out saving chunk batch for "${file.name}". Click Retry to re-upload.`
          );
          const uploadedSoFar = Math.min(i + slice.length, chunks.length);
          const pct = Math.min(89, Math.round(42 + (uploadedSoFar / chunks.length) * 47));
          emitProgress({
            stage: 'UPLOADING',
            percent: pct,
            message: `Uploaded ${uploadedSoFar}/${chunks.length} optimized chunk(s)...`,
            originalSize: optimization.originalSize,
            optimizedSize: optimization.optimizedSize,
            spaceSavedBytes: optimization.spaceSavedBytes,
            compressionPercent: optimization.compressionPercent,
            compressionStatus: optimization.compressionStatus,
            compressionMethod: String(docPayload.compressionMethod),
          });
        }
      }

      // Lightweight read-back verification using getCountFromServer (1 read unit vs downloading entire file back)
      emitProgress({
        stage: 'VERIFYING_STORAGE',
        percent: 93,
        message: 'Verifying stored file integrity and activating record...',
        originalSize: optimization.originalSize,
        optimizedSize: optimization.optimizedSize,
        spaceSavedBytes: optimization.spaceSavedBytes,
        compressionPercent: optimization.compressionPercent,
        compressionStatus: optimization.compressionStatus,
        compressionMethod: String(docPayload.compressionMethod),
      });

      const verifyChunksOwnerId = extractFirestoreStorageDocId(finalStoragePath, docId);
      const countSnap = await withUploadTimeout(
        getCountFromServer(collection(db, 'documents', verifyChunksOwnerId, 'chunks')),
        15000,
        'Timed out verifying stored file chunks.'
      );
      const actualChunkCount = countSnap.data().count;
      if (actualChunkCount !== finalChunkCount) {
        throw new Error(
          `Storage integrity check failed (${actualChunkCount}/${finalChunkCount} chunks stored).`
        );
      }

      // Promote staged document to active (isCurrent: true, chunkCount: finalChunkCount) and archive replaced revisions
      if (!dedupDoc) {
        const finalizeBatch = writeBatch(db);
        for (const prev of docsToArchive) {
          finalizeBatch.update(doc(db, 'documents', prev.id), { isCurrent: false });
        }
        finalizeBatch.update(docRef, {
          chunkCount: finalChunkCount,
          isCurrent: true,
        });
        await commitWithSingleRetry(
          () => finalizeBatch.commit(),
          `Timed out activating uploaded document "${file.name}".`
        );
      }
    } catch (commitErr) {
      // Atomic cleanup on failure so partial/broken records are never left behind
      for (let i = 0; i < createdChunkIds.length; i += 20) {
        const delBatch = writeBatch(db);
        for (const cId of createdChunkIds.slice(i, i + 20)) {
          delBatch.delete(doc(db, 'documents', docId, 'chunks', cId));
        }
        await delBatch.commit().catch(() => {});
      }
      await deleteDoc(docRef).catch(() => {});
      if (isQuotaExceededError(commitErr)) {
        throw new Error(formatFirestoreErrorMessage(commitErr));
      }
      if (commitErr instanceof Error && commitErr.message.includes('timed out')) {
        throw commitErr;
      }
      const rawMsg = commitErr instanceof Error ? commitErr.message : String(commitErr);
      if (rawMsg.toLowerCase().includes('permission') || rawMsg.toLowerCase().includes('insufficient')) {
        throw new Error(
          actor.role === 'SUPER_ADMIN'
            ? `Upload failed for "${file.name}": ${rawMsg}`
            : `Permission denied uploading "${file.name}". Confirm your account role has document upload permission.`
        );
      }
      throw new Error(`Upload failed for "${file.name}": ${rawMsg}`);
    }

    emitProgress({
      stage: 'SAVING_METADATA',
      percent: 97,
      message: 'Recording permanent audit log...',
      originalSize: optimization.originalSize,
      optimizedSize: optimization.optimizedSize,
      spaceSavedBytes: optimization.spaceSavedBytes,
      compressionPercent: optimization.compressionPercent,
      compressionStatus: optimization.compressionStatus,
      compressionMethod: String(docPayload.compressionMethod),
    });

    const docRefString = `${projectCode}/${docId}/${optimization.storedFileName}`;
    await logAudit({
      actor,
      action: isReplacing ? 'DOCUMENT REPLACE' : 'DOCUMENT UPLOAD',
      moduleName: 'Document Center',
      recordId: docId,
      txRef: generateTxRef(isReplacing ? 'DOCREP' : 'DOC'),
      projectId,
      projectCode: projectCode.trim(),
      previousValues: isReplacing
        ? { replacedDocIds: docsToArchive.map((d) => d.id), replacedFiles: docsToArchive.map((d) => d.fileName) }
        : {},
      updatedValues: {
        documentId: logicalDocId,
        category,
        projectCode,
        poNumber: poNumber || '',
        dnNumber: dnNumber || '',
        sirNumber: sirNumber || '',
        itemCode: itemCode || '',
        fileName: optimization.originalFileName,
        storedFileName: optimization.storedFileName,
        originalFileSize: optimization.originalSize,
        compressedFileSize: optimization.optimizedSize,
        compressionPercent: optimization.compressionPercent,
        compressionStatus: optimization.compressionStatus,
        deduplicated: Boolean(dedupDoc),
        storageMode: 'FIRESTORE',
        version: nextVersion,
      },
      documentRef: docRefString,
      reason: isReplacing
        ? `Replaced attachment (v${nextVersion}, ${optimization.compressionPercent}% saved): ${optimization.originalFileName}`
        : `Uploaded attachment (${optimization.compressionPercent}% saved): ${optimization.originalFileName}`,
    }).catch(() => {});

    emitProgress({
      stage: 'COMPLETED',
      percent: 100,
      message: 'Verified & stored permanently.',
      originalSize: optimization.originalSize,
      optimizedSize: optimization.optimizedSize,
      spaceSavedBytes: optimization.spaceSavedBytes,
      compressionPercent: optimization.compressionPercent,
      compressionStatus: optimization.compressionStatus,
      compressionMethod: String(docPayload.compressionMethod),
    });

    return {
      id: docId,
      documentId: logicalDocId,
      category,
      projectId,
      projectCode: projectCode.trim(),
      projectName: projectName?.trim() || '',
      poNumber: poNumber?.trim() || '',
      dnNumber: dnNumber?.trim() || '',
      sirNumber: sirNumber?.trim() || '',
      itemCode: itemCode?.trim() || '',
      itemDescription: cleanDesc,
      supplierName: supplierName?.trim() || '',
      ...(resolvedInventoryItemId ? { inventoryItemId: resolvedInventoryItemId } : {}),
      recordId: recordId?.trim() || '',
      originalFileName: optimization.originalFileName,
      storedFileName: optimization.storedFileName,
      storageFileId: finalStorageFileId,
      storagePath: finalStoragePath,
      downloadUrl: finalDownloadUrl,
      fileType: optimization.storedFileType,
      originalFileType: optimization.originalFileType,
      fileSize: optimization.optimizedSize,
      originalFileSize: optimization.originalSize,
      compressedFileSize: optimization.optimizedSize,
      spaceSavedBytes: optimization.spaceSavedBytes,
      compressionStatus: optimization.compressionStatus,
      compressionPercent: optimization.compressionPercent,
      compressionMethod: String(docPayload.compressionMethod),
      originalSha256: optimization.originalSha256,
      optimizedSha256: optimization.optimizedSha256,
      isOptimized: true,
      ...(previousDocId ? { previousDocId } : {}),
      ...(dedupDoc ? { deduplicatedFromDocId: dedupDoc.id } : {}),
      storageMode: 'FIRESTORE',
      chunkCount: finalChunkCount,
      version: nextVersion,
      isCurrent: true,
      uploadedBy: uploaderUid,
      uploadedByName: uploaderName,
      notes: notes?.trim() || '',
    };
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await logFailedDocumentUpload({
        actor,
        fileName: file?.name || 'unknown',
        fileSize: file?.size || 0,
        projectId,
        projectCode: projectCode.trim(),
        category,
        reason: errMsg,
      });
    }
    throw err;
  }
}

export interface ValidatedStorageDocument {
  blob: Blob;
  bytes: Uint8Array;
  objectUrl: string;
  freshUrl: string;
  contentType: string;
  size: number;
}

export async function validateAndFetchErpDocument(docRecord: ErpDocument): Promise<ValidatedStorageDocument> {
  const isFirestoreStored =
    docRecord.storageMode === 'FIRESTORE' ||
    (docRecord.storagePath || '').startsWith('firestore://');

  if (isFirestoreStored) {
    const targetChunkDocId = extractFirestoreStorageDocId(docRecord.storagePath, docRecord.id);
    let chunksSnap;
    try {
      chunksSnap = await getDocs(collection(db, 'documents', targetChunkDocId, 'chunks'));
    } catch (err) {
      if (isQuotaExceededError(err)) {
        throw new Error(formatFirestoreErrorMessage(err));
      }
      throw err;
    }
    const chunkList = chunksSnap.docs
      .map((d) => d.data() as { chunkIndex: number; data: string; byteLength: number })
      .sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));

    const expectedCount = docRecord.chunkCount ?? 0;
    if (expectedCount > 0 && chunkList.length < expectedCount) {
      throw new Error(
        `Document "${docRecord.originalFileName}" has missing data chunks (${chunkList.length}/${expectedCount}). Please re-upload or replace the file.`
      );
    }

    const decodedArrays = chunkList.map((c) => base64ToUint8Array(c.data));
    const totalLength = decodedArrays.reduce((s, a) => s + a.length, 0);
    if (totalLength <= 0) {
      throw new Error(`Document "${docRecord.originalFileName}" returned empty content from permanent storage.`);
    }

    const expectedByteSize = docRecord.compressedFileSize ?? docRecord.fileSize;
    if (expectedByteSize > 0 && totalLength !== expectedByteSize) {
      throw new Error(
        `Document "${docRecord.originalFileName}" size mismatch (${totalLength}/${expectedByteSize} bytes). File may be incomplete.`
      );
    }

    const mergedBytes = new Uint8Array(totalLength);
    let offset = 0;
    for (const arr of decodedArrays) {
      mergedBytes.set(arr, offset);
      offset += arr.length;
    }

    const contentType = docRecord.fileType || 'application/octet-stream';
    const ab = mergedBytes.buffer.slice(mergedBytes.byteOffset, mergedBytes.byteOffset + mergedBytes.byteLength) as ArrayBuffer;
    const blob = new Blob([ab], { type: contentType });
    const objectUrl = URL.createObjectURL(blob);
    return {
      blob,
      bytes: mergedBytes,
      objectUrl,
      freshUrl: docRecord.downloadUrl || objectUrl,
      contentType,
      size: mergedBytes.length,
    };
  }

  if (!docRecord.storagePath) {
    throw new Error('This document record is missing its storage path.');
  }

  const storageRef = ref(storage, docRecord.storagePath);
  try {
    const fetchPromise = Promise.all([
      getMetadata(storageRef),
      getDownloadURL(storageRef),
      getBlob(storageRef),
    ]);
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('storage/retry-limit-exceeded')), 6000)
    );
    const [meta, freshUrl, blob] = await Promise.race([fetchPromise, timeoutPromise]);
    const contentType = meta.contentType || docRecord.fileType || 'application/octet-stream';
    const typedBlob = blob.type ? blob : new Blob([blob], { type: contentType });
    const bytes = new Uint8Array(await typedBlob.arrayBuffer());
    const objectUrl = URL.createObjectURL(typedBlob);
    return {
      blob: typedBlob,
      bytes,
      objectUrl,
      freshUrl,
      contentType,
      size: meta.size || docRecord.fileSize || bytes.length,
    };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || (err instanceof Error ? err.message : '');
    if (code === 'storage/object-not-found') {
      throw new Error(
        `File "${docRecord.originalFileName}" no longer exists in Cloud Storage. An Admin can replace this attachment or remove the broken record.`
      );
    }
    if (code === 'storage/unauthorized') {
      throw new Error(
        'Cloud Storage permission denied (storage/unauthorized). Verify your account session and storage rules.'
      );
    }
    if (code === 'storage/retry-limit-exceeded') {
      throw new Error('Cloud Storage timed out. If this was a legacy file, re-upload it so it is stored permanently in the Firestore database.');
    }
    throw err instanceof Error ? err : new Error('Failed to load file from Cloud Document Storage.');
  }
}

export interface BulkOptimizationPreview {
  docRecord: ErpDocument;
  originalSize: number;
  optimizedSize: number;
  spaceSavedBytes: number;
  compressionPercent: number;
  compressionStatus: ErpDocument['compressionStatus'];
  compressionMethod: string;
  integrityVerified: boolean;
  optimization: Omit<DocumentOptimizationResult, 'optimizedFile'>;
}

export async function previewExistingDocumentOptimization(
  docRecord: ErpDocument
): Promise<BulkOptimizationPreview> {
  const fetched = await validateAndFetchErpDocument(docRecord);
  const opt = await optimizeBufferForStorage({
    fileName: docRecord.originalFileName,
    mimeType: docRecord.fileType,
    bytes: fetched.bytes,
  });

  return {
    docRecord,
    originalSize: opt.originalSize,
    optimizedSize: opt.optimizedSize,
    spaceSavedBytes: opt.spaceSavedBytes,
    compressionPercent: opt.compressionPercent,
    compressionStatus: opt.compressionStatus,
    compressionMethod: opt.compressionMethod,
    integrityVerified: opt.optimizedBytes.length > 0 && opt.optimizedBytes.length <= opt.originalSize,
    optimization: opt,
  };
}

export async function optimizeExistingErpDocument(
  actor: ActorInfo,
  docRecord: ErpDocument,
  precomputed?: Omit<DocumentOptimizationResult, 'optimizedFile'>
): Promise<ErpDocument> {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') {
    throw new Error('Only Administrators or Super Administrators can optimize existing documents.');
  }

  let opt = precomputed;
  if (!opt) {
    const preview = await previewExistingDocumentOptimization(docRecord);
    opt = preview.optimization;
  }

  if (opt.spaceSavedBytes <= 0) {
    throw new Error(`"${docRecord.originalFileName}" is already optimized (${opt.compressionMethod}).`);
  }

  const newDocId = makeDocId('doc');
  const nextVersion = (docRecord.version || 1) + 1;
  const logicalDocId = docRecord.documentId || docRecord.id;
  const allBytes = opt.optimizedBytes;
  const chunks: { index: number; b64: string; byteLength: number }[] = [];

  for (let offset = 0, idx = 0; offset < allBytes.length; offset += FIRESTORE_DOC_CHUNK_BYTES, idx++) {
    const end = Math.min(offset + FIRESTORE_DOC_CHUNK_BYTES, allBytes.length);
    const slice = allBytes.subarray(offset, end);
    chunks.push({
      index: idx,
      b64: uint8ArrayToBase64(slice),
      byteLength: slice.byteLength,
    });
  }

  if (chunks.length === 0 || chunks.length >= 100) {
    throw new Error(`Unable to split optimized "${docRecord.originalFileName}" into valid storage chunks.`);
  }

  const finalStoragePath = `firestore://documents/${newDocId}`;
  const uploaderUid = auth.currentUser?.uid || actor.uid;
  const uploaderName = truncateStr(actor.displayName || actor.email || 'Admin', 120);

  const newPayload: Record<string, unknown> = {
    documentId: logicalDocId,
    category: docRecord.category,
    projectId: docRecord.projectId,
    projectCode: truncateStr(docRecord.projectCode, 40),
    ...(docRecord.projectName ? { projectName: truncateStr(docRecord.projectName, 160) } : {}),
    poNumber: truncateStr(docRecord.poNumber || '', 60),
    dnNumber: truncateStr(docRecord.dnNumber || '', 60),
    sirNumber: truncateStr(docRecord.sirNumber || '', 60),
    itemCode: truncateStr(docRecord.itemCode || '', 50),
    itemDescription: truncateStr(cleanItemDescription(docRecord.itemDescription || ''), 300),
    supplierName: truncateStr(docRecord.supplierName || '', 160),
    ...(docRecord.inventoryItemId ? { inventoryItemId: truncateStr(docRecord.inventoryItemId, 128) } : {}),
    recordId: truncateStr(docRecord.recordId || '', 128),
    originalFileName: truncateStr(docRecord.originalFileName, 255),
    storedFileName: truncateStr(opt.storedFileName, 255),
    storageFileId: newDocId,
    storagePath: finalStoragePath,
    downloadUrl: finalStoragePath,
    fileType: truncateStr(opt.storedFileType, 160),
    originalFileType: truncateStr(opt.originalFileType, 160),
    fileSize: opt.optimizedSize,
    originalFileSize: opt.originalSize,
    compressedFileSize: opt.optimizedSize,
    spaceSavedBytes: opt.spaceSavedBytes,
    compressionStatus: opt.compressionStatus,
    compressionPercent: opt.compressionPercent,
    compressionMethod: truncateStr(opt.compressionMethod, 200),
    originalSha256: opt.originalSha256,
    optimizedSha256: opt.optimizedSha256,
    isOptimized: true,
    previousDocId: docRecord.id,
    storageMode: 'FIRESTORE',
    chunkCount: chunks.length,
    version: nextVersion,
    isCurrent: true,
    uploadedBy: uploaderUid,
    uploadedByName: uploaderName,
    uploadedAt: serverTimestamp(),
    notes: truncateStr(
      `Admin storage optimization from v${docRecord.version || 1} (${opt.compressionPercent}% saved). Original preserved in revision history.`,
      500
    ),
  };

  const createdChunkIds: string[] = [];
  const newDocRef = doc(db, 'documents', newDocId);
  const stagingBatch = writeBatch(db);
  stagingBatch.set(newDocRef, { ...newPayload, chunkCount: 0, isCurrent: false });

  try {
    await withUploadTimeout(stagingBatch.commit(), FIRESTORE_COMMIT_TIMEOUT_MS, 'Optimization commit timed out.');
    for (let i = 0; i < chunks.length; i += FIRESTORE_CHUNKS_PER_BATCH) {
      const subBatch = writeBatch(db);
      for (const c of chunks.slice(i, i + FIRESTORE_CHUNKS_PER_BATCH)) {
        const cId = `chunk_${String(c.index).padStart(4, '0')}`;
        subBatch.set(doc(db, 'documents', newDocId, 'chunks', cId), {
          documentId: newDocId,
          chunkIndex: c.index,
          data: c.b64,
          byteLength: c.byteLength,
          uploadedBy: uploaderUid,
          uploadedAt: serverTimestamp(),
        });
        createdChunkIds.push(cId);
      }
      await withUploadTimeout(subBatch.commit(), FIRESTORE_COMMIT_TIMEOUT_MS, 'Optimization chunk write timed out.');
    }

    // Verify stored chunks using 1-read getCountFromServer before flipping active version
    const verifiedCountSnap = await getCountFromServer(collection(db, 'documents', newDocId, 'chunks'));
    if (verifiedCountSnap.data().count !== chunks.length) {
      throw new Error('Optimized file chunk verification failed.');
    }

    const finalizeBatch = writeBatch(db);
    finalizeBatch.update(doc(db, 'documents', docRecord.id), { isCurrent: false });
    finalizeBatch.update(newDocRef, { chunkCount: chunks.length, isCurrent: true });
    await withUploadTimeout(finalizeBatch.commit(), FIRESTORE_COMMIT_TIMEOUT_MS, 'Optimization activation timed out.');
  } catch (err) {
    for (let i = 0; i < createdChunkIds.length; i += 20) {
      const delBatch = writeBatch(db);
      for (const cId of createdChunkIds.slice(i, i + 20)) {
        delBatch.delete(doc(db, 'documents', newDocId, 'chunks', cId));
      }
      await delBatch.commit().catch(() => {});
    }
    await deleteDoc(newDocRef).catch(() => {});
    if (isQuotaExceededError(err)) {
      throw new Error(formatFirestoreErrorMessage(err));
    }
    throw err;
  }

  await logAudit({
    actor,
    action: 'DOCUMENT OPTIMIZE',
    moduleName: 'Document Center',
    recordId: newDocId,
    txRef: generateTxRef('DOCOPT'),
    projectId: docRecord.projectId,
    projectCode: docRecord.projectCode,
    previousValues: {
      docId: docRecord.id,
      version: docRecord.version,
      fileSize: opt.originalSize,
    },
    updatedValues: {
      docId: newDocId,
      documentId: logicalDocId,
      version: nextVersion,
      compressedFileSize: opt.optimizedSize,
      spaceSavedBytes: opt.spaceSavedBytes,
      compressionPercent: opt.compressionPercent,
      method: opt.compressionMethod,
    },
    documentRef: `${docRecord.projectCode}/${newDocId}/${docRecord.originalFileName}`,
    reason: `Optimized existing document "${docRecord.originalFileName}" (saved ${opt.compressionPercent}%, v${docRecord.version} retained for recovery)`,
  }).catch(() => {});

  return {
    ...docRecord,
    id: newDocId,
    documentId: logicalDocId,
    storedFileName: opt.storedFileName,
    storageFileId: newDocId,
    storagePath: finalStoragePath,
    downloadUrl: finalStoragePath,
    fileType: opt.storedFileType,
    originalFileType: opt.originalFileType,
    fileSize: opt.optimizedSize,
    originalFileSize: opt.originalSize,
    compressedFileSize: opt.optimizedSize,
    spaceSavedBytes: opt.spaceSavedBytes,
    compressionStatus: opt.compressionStatus,
    compressionPercent: opt.compressionPercent,
    compressionMethod: opt.compressionMethod,
    originalSha256: opt.originalSha256,
    optimizedSha256: opt.optimizedSha256,
    isOptimized: true,
    previousDocId: docRecord.id,
    storageMode: 'FIRESTORE',
    chunkCount: chunks.length,
    version: nextVersion,
    isCurrent: true,
    uploadedBy: actor.uid,
    uploadedByName: uploaderName,
  };
}

export async function restoreErpDocumentRevision(
  actor: ActorInfo,
  targetRevision: ErpDocument,
  groupDocs: ErpDocument[]
): Promise<void> {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') {
    throw new Error('Only Administrators or Super Administrators can restore document revisions.');
  }

  // Validate target revision is readable before switching active version
  await validateAndFetchErpDocument(targetRevision).then((res) => {
    URL.revokeObjectURL(res.objectUrl);
  });

  const batch = writeBatch(db);
  for (const d of groupDocs) {
    if (d.id === targetRevision.id) {
      batch.update(doc(db, 'documents', d.id), { isCurrent: true });
    } else if (d.isCurrent) {
      batch.update(doc(db, 'documents', d.id), { isCurrent: false });
    }
  }
  await batch.commit();

  await logAudit({
    actor,
    action: 'DOCUMENT REPLACE',
    moduleName: 'Document Center',
    recordId: targetRevision.id,
    txRef: generateTxRef('DOCRST'),
    projectId: targetRevision.projectId,
    projectCode: targetRevision.projectCode,
    previousValues: { activeDocs: groupDocs.filter((d) => d.isCurrent).map((d) => ({ id: d.id, version: d.version })) },
    updatedValues: { restoredDocId: targetRevision.id, version: targetRevision.version },
    documentRef: `${targetRevision.projectCode}/${targetRevision.id}/${targetRevision.originalFileName}`,
    reason: `Restored revision v${targetRevision.version} of "${targetRevision.originalFileName}"`,
  }).catch(() => {});
}

export async function logDocumentDownloadAudit(
  actor: ActorInfo,
  docRecord: ErpDocument,
  method: 'DOWNLOAD' | 'PRINT'
): Promise<void> {
  try {
    await logAudit({
      actor,
      action: 'DOCUMENT DOWNLOAD',
      moduleName: 'Document Center',
      recordId: docRecord.id,
      txRef: generateTxRef(method === 'PRINT' ? 'DOCPRN' : 'DOCDL'),
      projectId: docRecord.projectId,
      projectCode: docRecord.projectCode,
      previousValues: {},
      updatedValues: {
        method,
        fileName: docRecord.storedFileName || docRecord.originalFileName,
        category: docRecord.category,
        poNumber: docRecord.poNumber || '',
        dnNumber: docRecord.dnNumber || '',
        sirNumber: docRecord.sirNumber || '',
      },
      documentRef: `${docRecord.projectCode}/${docRecord.id}/${docRecord.originalFileName}`,
      reason: `${method === 'PRINT' ? 'Printed' : 'Downloaded'} document: ${docRecord.originalFileName}`,
    });
  } catch {
    // Non-blocking audit log on download/print
  }
}

export async function updateErpDocumentMetadata(
  actor: ActorInfo,
  docRecord: ErpDocument,
  updates: {
    category: DocumentCategory;
    poNumber?: string;
    dnNumber?: string;
    sirNumber?: string;
    itemCode?: string;
    itemDescription?: string;
    supplierName?: string;
    notes?: string;
  }
): Promise<void> {
  const cleanDesc = cleanItemDescription(updates.itemDescription || '');
  try {
    await updateDoc(doc(db, 'documents', docRecord.id), {
      category: updates.category,
      poNumber: truncateStr(updates.poNumber?.trim() || '', 60),
      dnNumber: truncateStr(updates.dnNumber?.trim() || '', 60),
      sirNumber: truncateStr(updates.sirNumber?.trim() || '', 60),
      itemCode: truncateStr(updates.itemCode?.trim() || '', 50),
      itemDescription: truncateStr(cleanDesc, 300),
      supplierName: truncateStr(updates.supplierName?.trim() || '', 160),
      notes: truncateStr(updates.notes?.trim() || '', 500),
    });

    await logAudit({
      actor,
      action: 'UPDATE',
      moduleName: 'Document Center',
      recordId: docRecord.id,
      txRef: generateTxRef('DOCED'),
      projectId: docRecord.projectId,
      projectCode: docRecord.projectCode,
      previousValues: {
        category: docRecord.category,
        poNumber: docRecord.poNumber || '',
        dnNumber: docRecord.dnNumber || '',
        sirNumber: docRecord.sirNumber || '',
        itemCode: docRecord.itemCode || '',
        itemDescription: docRecord.itemDescription || '',
        supplierName: docRecord.supplierName || '',
      },
      updatedValues: {
        category: updates.category,
        poNumber: updates.poNumber || '',
        dnNumber: updates.dnNumber || '',
        sirNumber: updates.sirNumber || '',
        itemCode: updates.itemCode || '',
        itemDescription: cleanDesc,
        supplierName: updates.supplierName || '',
      },
      documentRef: `${docRecord.projectCode}/${docRecord.id}/${docRecord.originalFileName}`,
      reason: `Updated document metadata for ${docRecord.originalFileName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `documents/${docRecord.id}`);
  }
}

export async function deleteErpDocument(actor: ActorInfo, docRecord: ErpDocument, reason: string): Promise<void> {
  try {
    const ownedStoragePath = `firestore://documents/${docRecord.id}`;
    const chunksSnap = await getDocs(collection(db, 'documents', docRecord.id, 'chunks')).catch(() => null);

    // If any deduplicated documents in the project still reference this document's chunks, transfer ownership before deleting
    if (chunksSnap && !chunksSnap.empty) {
      const projectDocsSnap = await getDocs(
        query(collection(db, 'documents'), where('projectId', '==', docRecord.projectId))
      ).catch(() => null);

      const dependents: string[] = [];
      projectDocsSnap?.forEach((d) => {
        if (d.id !== docRecord.id) {
          const data = d.data() as ErpDocument;
          if (data.storagePath === ownedStoragePath || data.deduplicatedFromDocId === docRecord.id) {
            dependents.push(d.id);
          }
        }
      });

      if (dependents.length > 0) {
        const newOwnerId = dependents[0];
        const newOwnerPath = `firestore://documents/${newOwnerId}`;
        const chunkDocs = chunksSnap.docs;
        for (let i = 0; i < chunkDocs.length; i += 5) {
          const copyBatch = writeBatch(db);
          chunkDocs.slice(i, i + 5).forEach((c) => {
            const cData = c.data() as { chunkIndex: number; data: string; byteLength: number };
            copyBatch.set(doc(db, 'documents', newOwnerId, 'chunks', c.id), {
              documentId: newOwnerId,
              chunkIndex: cData.chunkIndex,
              data: cData.data,
              byteLength: cData.byteLength,
              uploadedBy: auth.currentUser?.uid || actor.uid,
              uploadedAt: serverTimestamp(),
            });
          });
          await copyBatch.commit();
        }
        const updateBatch = writeBatch(db);
        for (const depId of dependents) {
          updateBatch.update(doc(db, 'documents', depId), {
            storagePath: newOwnerPath,
            downloadUrl: newOwnerPath,
            storageFileId: newOwnerId,
            deduplicatedFromDocId: depId === newOwnerId ? '' : newOwnerId,
            chunkCount: chunkDocs.length,
          });
        }
        await updateBatch.commit();
      }
    }

    // Delete this document's chunks (if any)
    if (chunksSnap && !chunksSnap.empty) {
      const docs = chunksSnap.docs;
      for (let i = 0; i < docs.length; i += 20) {
        const batch = writeBatch(db);
        docs.slice(i, i + 20).forEach((c) => batch.delete(c.ref));
        await batch.commit();
      }
    }

    if (docRecord.storagePath && !docRecord.storagePath.startsWith('firestore://')) {
      try {
        await deleteObject(ref(storage, docRecord.storagePath));
      } catch {
        // File might already be removed from storage; continue deleting metadata
      }
    }
    await deleteDoc(doc(db, 'documents', docRecord.id));
    await logAudit({
      actor,
      action: 'DELETE',
      moduleName: 'Document Center',
      recordId: docRecord.id,
      txRef: generateTxRef('DOCDEL'),
      projectId: docRecord.projectId,
      projectCode: docRecord.projectCode,
      previousValues: {
        fileName: docRecord.originalFileName,
        category: docRecord.category,
        poNumber: docRecord.poNumber || '',
        dnNumber: docRecord.dnNumber || '',
        sirNumber: docRecord.sirNumber || '',
        version: docRecord.version,
      },
      updatedValues: {},
      documentRef: `${docRecord.projectCode}/${docRecord.id}/${docRecord.originalFileName}`,
      reason: reason || `Removed document ${docRecord.originalFileName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `documents/${docRecord.id}`);
  }
}

// ============================================================================
// SUPPLIERS & VENDORS DIRECTORY CRUD
// ============================================================================

export function makeSupplierDocId(nameOrCode: string): string {
  return sanitizeDocId(`sup_${nameOrCode.trim().toLowerCase()}`);
}

export async function generateNextSupplierCode(existingSuppliers: Pick<SupplierRecord, 'supplierCode'>[]): Promise<string> {
  let maxNum = 0;
  for (const s of existingSuppliers) {
    const match = /^SUP-(\d+)$/i.exec((s.supplierCode || '').trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `SUP-${String(maxNum + 1).padStart(3, '0')}`;
}

export interface UpsertSupplierInput {
  supplierCode: string;
  supplierName: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  status: SupplierStatus;
  address?: string;
  notes?: string;
}

async function syncSupplierNameIntoGlobalSettings(
  name: string,
  remove = false,
  actorUid?: string
): Promise<void> {
  const cleanName = name.trim();
  if (!cleanName) return;
  try {
    const settingsRef = doc(db, 'systemSettings', 'global');
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) return;
    const data = snap.data() as SystemSettings;
    const list = Array.isArray(data.suppliers) ? [...data.suppliers] : [];
    const existsIdx = list.findIndex((s) => s.trim().toLowerCase() === cleanName.toLowerCase());
    if (remove) {
      if (existsIdx === -1) return;
      list.splice(existsIdx, 1);
    } else {
      if (existsIdx !== -1) {
        if (list[existsIdx] === cleanName) return;
        list[existsIdx] = cleanName;
      } else {
        list.push(cleanName);
      }
    }
    await updateDoc(settingsRef, {
      suppliers: list.slice(0, 100),
      ...(actorUid ? { updatedBy: actorUid } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking sync to systemSettings dropdown catalog
  }
}

export async function upsertSupplier(
  actor: ActorInfo,
  input: UpsertSupplierInput,
  existing?: SupplierRecord | null,
  allSuppliers: SupplierRecord[] = []
): Promise<string> {
  const cleanName = input.supplierName.trim();
  const cleanCode = input.supplierCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
  if (cleanName.length < 2) throw new Error('Supplier Name must be at least 2 characters.');
  if (!cleanCode) throw new Error('Supplier Code is required.');

  const duplicateName = allSuppliers.find(
    (s) =>
      (!existing || s.id !== existing.id) &&
      s.supplierName.trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicateName && !duplicateName.isVirtual) {
    throw new Error(`Supplier "${cleanName}" already exists (${duplicateName.supplierCode}).`);
  }

  const duplicateCode = allSuppliers.find(
    (s) =>
      (!existing || s.id !== existing.id) &&
      s.supplierCode.trim().toUpperCase() === cleanCode
  );
  if (duplicateCode && !duplicateCode.isVirtual) {
    throw new Error(`Supplier Code "${cleanCode}" is already assigned to ${duplicateCode.supplierName}.`);
  }

  const isUpdateExistingDoc = Boolean(existing && !existing.isVirtual);
  const id = isUpdateExistingDoc && existing ? existing.id : makeSupplierDocId(cleanName);

  try {
    if (isUpdateExistingDoc && existing) {
      await updateDoc(doc(db, 'suppliers', id), {
        supplierCode: truncateStr(cleanCode, 40),
        supplierName: truncateStr(cleanName, 160),
        contactPerson: truncateStr(input.contactPerson?.trim() || '', 120),
        phone: truncateStr(input.phone?.trim() || '', 40),
        email: truncateStr(input.email?.trim() || '', 180),
        status: input.status,
        address: truncateStr(input.address?.trim() || '', 300),
        notes: truncateStr(input.notes?.trim() || '', 500),
        updatedAt: serverTimestamp(),
      });
      await logAudit({
        actor,
        action: 'UPDATE',
        moduleName: 'Suppliers & Vendors',
        recordId: id,
        txRef: generateTxRef('SUP'),
        previousValues: {
          supplierCode: existing.supplierCode,
          supplierName: existing.supplierName,
          status: existing.status,
        },
        updatedValues: {
          supplierCode: cleanCode,
          supplierName: cleanName,
          status: input.status,
        },
        reason: `Updated supplier profile for ${cleanName}`,
      });
    } else {
      await setDoc(doc(db, 'suppliers', id), {
        supplierCode: truncateStr(cleanCode, 40),
        supplierName: truncateStr(cleanName, 160),
        contactPerson: truncateStr(input.contactPerson?.trim() || '', 120),
        phone: truncateStr(input.phone?.trim() || '', 40),
        email: truncateStr(input.email?.trim() || '', 180),
        status: input.status,
        address: truncateStr(input.address?.trim() || '', 300),
        notes: truncateStr(input.notes?.trim() || '', 500),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logAudit({
        actor,
        action: 'CREATE',
        moduleName: 'Suppliers & Vendors',
        recordId: id,
        txRef: generateTxRef('SUP'),
        previousValues: {},
        updatedValues: {
          supplierCode: cleanCode,
          supplierName: cleanName,
          status: input.status,
        },
        reason: `Registered supplier ${cleanName} (${cleanCode})`,
      });
    }

    if (input.status === 'Active') {
      await syncSupplierNameIntoGlobalSettings(cleanName, false, actor.uid);
    }
    return id;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('already exists') || error.message.includes('already assigned'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `suppliers/${id}`);
  }
}

export async function updateSupplierStatus(
  actor: ActorInfo,
  supplier: SupplierRecord,
  status: SupplierStatus
): Promise<void> {
  if (supplier.isVirtual) {
    await upsertSupplier(
      actor,
      {
        supplierCode: supplier.supplierCode,
        supplierName: supplier.supplierName,
        contactPerson: supplier.contactPerson,
        phone: supplier.phone,
        email: supplier.email,
        status,
        address: supplier.address,
        notes: supplier.notes,
      },
      null
    );
    return;
  }

  try {
    await updateDoc(doc(db, 'suppliers', supplier.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actor,
      action: 'UPDATE',
      moduleName: 'Suppliers & Vendors',
      recordId: supplier.id,
      txRef: generateTxRef('SUPST'),
      previousValues: { supplierName: supplier.supplierName, status: supplier.status },
      updatedValues: { supplierName: supplier.supplierName, status },
      reason: `Changed supplier "${supplier.supplierName}" status to ${status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `suppliers/${supplier.id}`);
  }
}

export async function deleteSupplier(
  actor: ActorInfo,
  supplier: SupplierRecord,
  reason?: string
): Promise<void> {
  try {
    const [poSnap, recSnap, balSnap] = await Promise.all([
      getDocs(query(collection(db, 'purchaseOrders'), where('supplierName', '==', supplier.supplierName))),
      getDocs(query(collection(db, 'stockReceipts'), where('supplierName', '==', supplier.supplierName))),
      getDocs(query(collection(db, 'inventoryBalances'), where('supplierName', '==', supplier.supplierName))),
    ]);

    if (!poSnap.empty || !recSnap.empty || !balSnap.empty) {
      throw new Error(
        `Cannot delete supplier "${supplier.supplierName}" while it is referenced by ${poSnap.size} PO line(s), ${recSnap.size} receipt(s), or ${balSnap.size} stock balance(s). Set status to Inactive instead.`
      );
    }

    if (!supplier.isVirtual) {
      await deleteDoc(doc(db, 'suppliers', supplier.id));
    }
    await syncSupplierNameIntoGlobalSettings(supplier.supplierName, true, actor.uid);
    await logAudit({
      actor,
      action: 'DELETE',
      moduleName: 'Suppliers & Vendors',
      recordId: supplier.id,
      txRef: generateTxRef('SUPDEL'),
      previousValues: { supplierCode: supplier.supplierCode, supplierName: supplier.supplierName, status: supplier.status },
      updatedValues: {},
      reason: reason || `Removed unused supplier ${supplier.supplierName}`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Cannot delete supplier')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `suppliers/${supplier.id}`);
  }
}

export async function syncSuppliersFromSettingsNames(
  actor: ActorInfo,
  supplierNames: string[],
  existingSuppliers: SupplierRecord[]
): Promise<void> {
  const existingByName = new Map(
    existingSuppliers.filter((s) => !s.isVirtual).map((s) => [s.supplierName.trim().toLowerCase(), s])
  );
  const currentMax = [...existingSuppliers];
  for (const rawName of supplierNames) {
    const clean = rawName.trim();
    if (!clean) continue;
    if (!existingByName.has(clean.toLowerCase())) {
      const code = await generateNextSupplierCode(currentMax);
      const id = makeSupplierDocId(clean);
      try {
        await setDoc(doc(db, 'suppliers', id), {
          supplierCode: code,
          supplierName: truncateStr(clean, 160),
          contactPerson: '',
          phone: '',
          email: '',
          status: 'Active',
          address: '',
          notes: 'Synced from System Settings supplier catalog',
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        currentMax.push({
          id,
          supplierCode: code,
          supplierName: clean,
          contactPerson: '',
          phone: '',
          email: '',
          status: 'Active',
        });
      } catch {
        // Non-blocking sync
      }
    }
  }
}

export { MAX_DOC_UPLOAD_BYTES };



