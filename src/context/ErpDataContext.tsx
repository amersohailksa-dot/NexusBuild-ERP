import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  DocumentData,
  QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, isQuotaExceededError, formatFirestoreErrorMessage, OperationType } from '../firebase/config';
import { useAuth } from './AuthContext';
import { useToast } from '../components/ui/Toast';
import {
  AuditLog,
  ErpDocument,
  InventoryBalance,
  PasswordResetRequest,
  Project,
  ProjectSetting,
  PurchaseOrderLine,
  ReorderSetting,
  ReorderStatus,
  StockIssue,
  StockItem,
  StockReceipt,
  StockReturn,
  SupplierRecord,
  SystemSettings,
  UserInvite,
  UserProfile,
} from '../types/erp';
import {
  DEFAULT_SYSTEM_SETTINGS,
  fetchLegacyConsolidationState,
  makeSupplierDocId,
  markLegacyConsolidationDone,
  saveSystemSettings,
  syncAllUsersToLoginDirectory,
  syncAndConsolidateProjectRecords,
} from '../services/erpService';
import { getExpiryState, round2 } from '../utils/formatters';
import { COMPANY_NAME, isLegacyCompanyName, resolveCompanyName } from '../config/branding';
import {
  computeCanViewAllProjects,
  filterAuditLogsByProject,
  resolveRestoredProjectId,
} from '../utils/projectScope';
import { groupPurchaseOrders } from '../utils/poGrouping';
import {
  CANONICAL_SINGLE_PROJECT_CODE,
  DEFAULT_LEGACY_PROJECT_CODES,
  detectLegacyOrStaleProjectRecords,
  findCanonicalTargetProject,
} from '../utils/projectConsolidation';

export interface EnrichedInventoryRow extends InventoryBalance {
  serialNo: number;
  totalPoOrderQty: number;
  reorderLevel: number;
  reorderStatus: ReorderStatus;
  orderNowQty: number;
  expiryState: 'none' | 'expired' | 'near' | 'ok';
}

export interface DashboardMetrics {
  totalProjects: number;
  totalRegisteredMaterials: number;
  totalPurchaseOrders: number;
  totalPoLines: number;
  totalInventoryItems: number;
  totalMaterialReceivedQty: number;
  totalReceiptsCount: number;
  totalStockInQty: number;
  totalStockOutQty: number;
  availableStockBalance: number;
  totalInventoryValue: number;
  totalStockOutValue: number;
  totalPurchaseOrderValue: number;
  totalPurchaseOrderValueInclVat: number;
  totalPurchaseOrderValueExclVat: number;
  totalPurchaseOrderVatValue: number;
  totalSuppliersCount: number;
  activeSuppliersCount: number;
  pendingPOs: number;
  partiallyReceivedPOs: number;
  fullyReceivedPOs: number;
  lowStockItems: number;
  outOfStockItems: number;
  expiredMaterials: number;
  nearExpiryMaterials: number;
  reorderAlerts: number;
}

interface ErpDataContextValue {
  dataLoading: boolean;
  dataError: string | null;
  selectedProjectId: string;
  setSelectedProjectId: (projectId: string) => void;
  canViewAllProjects: boolean;
  projects: Project[];
  accessibleProjects: Project[];
  activeAccessibleProjects: Project[];
  suppliers: SupplierRecord[];
  stockItems: StockItem[];
  purchaseOrders: PurchaseOrderLine[];
  stockReceipts: StockReceipt[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  inventoryBalances: InventoryBalance[];
  enrichedInventory: EnrichedInventoryRow[];
  reorderSettings: ReorderSetting[];
  auditLogs: AuditLog[];
  scopedAuditLogs: AuditLog[];
  documents: ErpDocument[];
  users: UserProfile[];
  userInvites: UserInvite[];
  passwordResetRequests: PasswordResetRequest[];
  pendingPasswordRequests: PasswordResetRequest[];
  systemSettings: SystemSettings;
  projectSettingsMap: Record<string, ProjectSetting>;
  activeProjectSetting: ProjectSetting | null;
  effectiveSettings: SystemSettings;
  metrics: DashboardMetrics;
}

const ErpDataContext = createContext<ErpDataContextValue | null>(null);

function logListenerError(error: unknown, operationType: OperationType, path: string): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  console.error(
    'Firestore Listener Error:',
    JSON.stringify({
      error: rawMessage,
      operationType,
      path,
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
    })
  );
  if (isQuotaExceededError(error)) {
    return `${path}: ${formatFirestoreErrorMessage(error)}`;
  }
  return `${path}: ${rawMessage}`;
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().getTime();
  }
  if (val instanceof Date) return val.getTime();
  return 0;
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const res: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    res.push(arr.slice(i, i + size));
  }
  return res;
}

export const ErpDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser, profile, isAdmin, isSuperAdmin, canAccessProject, savePreferredProject } = useAuth();
  const { showToast } = useToast();
  const [selectedProjectId, setSelectedProjectIdState] = useState<string>('ALL');
  const [prefRestoredUid, setPrefRestoredUid] = useState<string | null>(null);
  const [projectsReady, setProjectsReady] = useState<boolean>(false);
  const [dataLoading, setDataLoading] = useState<boolean>(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const seenPwdReqIdsRef = useRef<Set<string> | null>(null);
  const attemptedProjectSyncSigsRef = useRef<Set<string>>(new Set());
  const startupConsolidationRef = useRef<string | null>(null);
  const rebrandedSettingsRef = useRef<boolean>(false);
  const [legacyMigrationStatus, setLegacyMigrationStatus] = useState<'loading' | 'pending' | 'done'>('loading');

  const [projects, setProjects] = useState<Project[]>([]);
  const [rawSuppliers, setRawSuppliers] = useState<SupplierRecord[]>([]);
  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderLine[]>([]);
  const [stockReceipts, setStockReceipts] = useState<StockReceipt[]>([]);
  const [stockIssues, setStockIssues] = useState<StockIssue[]>([]);
  const [stockReturns, setStockReturns] = useState<StockReturn[]>([]);
  const [inventoryBalances, setInventoryBalances] = useState<InventoryBalance[]>([]);
  const [reorderSettings, setReorderSettings] = useState<ReorderSetting[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [documents, setDocuments] = useState<ErpDocument[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [userInvites, setUserInvites] = useState<UserInvite[]>([]);
  const [passwordResetRequests, setPasswordResetRequests] = useState<PasswordResetRequest[]>([]);
  const [projectSettingsMap, setProjectSettingsMap] = useState<Record<string, ProjectSetting>>({});
  const [systemSettings, setSystemSettings] = useState<SystemSettings>({
    id: 'global',
    ...DEFAULT_SYSTEM_SETTINGS,
    updatedBy: 'system',
  });

  const assignedProjectsKey = useMemo(
    () => (profile?.assignedProjects ? [...profile.assignedProjects].sort().join(',') : ''),
    [profile?.assignedProjects]
  );

  // Phase 1: Identity-scoped subscriptions (projects, suppliers, master catalog, global settings, admin directories)
  useEffect(() => {
    if (!firebaseUser || !profile?.isActive) {
      setProjects([]);
      setRawSuppliers([]);
      setStockItems([]);
      setUsers([]);
      setUserInvites([]);
      setPasswordResetRequests([]);
      setProjectsReady(false);
      setDataLoading(false);
      return;
    }

    let cancelled = false;
    setProjectsReady(false);
    setDataError(null);
    const unsubs: (() => void)[] = [];

    const hasGlobalRead = isAdmin || Boolean(profile.assignedProjects?.includes('ALL'));

    if (hasGlobalRead) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'projects'), orderBy('projectCode', 'asc')),
          (snap) => {
            if (cancelled) return;
            const list = snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<Project, 'id'>) }))
              .sort((a, b) => a.projectCode.localeCompare(b.projectCode));
            setProjects(list);
            setProjectsReady(true);
          },
          (err) => {
            if (cancelled) return;
            const msg = logListenerError(err, OperationType.LIST, 'projects');
            setDataError((prev) => (prev ? `${prev}; ${msg}` : msg));
            setProjectsReady(true);
          }
        )
      );
    } else {
      const assignedIds = Array.from(
        new Set((profile.assignedProjects || []).filter((id) => Boolean(id) && id !== 'ALL'))
      );
      if (assignedIds.length === 0) {
        setProjects([]);
        setProjectsReady(true);
      } else {
        const projectMap = new Map<string, Project>();
        const settledIds = new Set<string>();
        assignedIds.forEach((pid) => {
          unsubs.push(
            onSnapshot(
              doc(db, 'projects', pid),
              (snap) => {
                if (cancelled) return;
                if (snap.exists()) {
                  projectMap.set(snap.id, { id: snap.id, ...(snap.data() as Omit<Project, 'id'>) });
                } else {
                  projectMap.delete(pid);
                }
                settledIds.add(pid);
                setProjects(
                  Array.from(projectMap.values()).sort((a, b) => a.projectCode.localeCompare(b.projectCode))
                );
                if (settledIds.size >= assignedIds.length) {
                  setProjectsReady(true);
                }
              },
              (err) => {
                if (cancelled) return;
                logListenerError(err, OperationType.GET, `projects/${pid}`);
                settledIds.add(pid);
                if (settledIds.size >= assignedIds.length) {
                  setProjectsReady(true);
                }
              }
            )
          );
        });
      }
    }

    unsubs.push(
      onSnapshot(
        query(collection(db, 'stockItems'), orderBy('itemCode', 'asc')),
        (snap) => {
          if (cancelled) return;
          setStockItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockItem, 'id'>) })));
        },
        (err) => {
          if (cancelled) return;
          const msg = logListenerError(err, OperationType.LIST, 'stockItems');
          setDataError((prev) => (prev ? `${prev}; ${msg}` : msg));
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'suppliers'),
        (snap) => {
          if (cancelled) return;
          const loaded = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierRecord, 'id'>) }))
            .sort((a, b) => a.supplierName.localeCompare(b.supplierName));
          setRawSuppliers(loaded);
        },
        (err) => {
          if (cancelled) return;
          logListenerError(err, OperationType.LIST, 'suppliers');
        }
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'systemSettings', 'global'),
        (snap) => {
          if (cancelled) return;
          if (snap.exists()) {
            const raw = snap.data() as Omit<SystemSettings, 'id'>;
            const normalizedCompanyName = resolveCompanyName(raw.companyName);
            const normalizedSettings: SystemSettings = {
              id: snap.id,
              ...raw,
              companyName: normalizedCompanyName,
            };
            setSystemSettings(normalizedSettings);

            if (
              !snap.metadata.fromCache &&
              isAdmin &&
              profile &&
              !rebrandedSettingsRef.current &&
              isLegacyCompanyName(raw.companyName)
            ) {
              rebrandedSettingsRef.current = true;
              saveSystemSettings(
                {
                  uid: profile.uid,
                  displayName: profile.displayName,
                  email: profile.email,
                  username: profile.username,
                  role: profile.role,
                },
                {
                  companyName: COMPANY_NAME,
                  companyAddress: raw.companyAddress ?? DEFAULT_SYSTEM_SETTINGS.companyAddress,
                  currencySymbol: raw.currencySymbol || DEFAULT_SYSTEM_SETTINGS.currencySymbol,
                  defaultVatPercent: raw.defaultVatPercent ?? DEFAULT_SYSTEM_SETTINGS.defaultVatPercent,
                  expiryWarningDays: raw.expiryWarningDays ?? DEFAULT_SYSTEM_SETTINGS.expiryWarningDays,
                  departments: raw.departments || DEFAULT_SYSTEM_SETTINGS.departments,
                  uoms: raw.uoms || DEFAULT_SYSTEM_SETTINGS.uoms,
                  manufacturers: raw.manufacturers || DEFAULT_SYSTEM_SETTINGS.manufacturers,
                  suppliers: raw.suppliers || DEFAULT_SYSTEM_SETTINGS.suppliers,
                },
                { id: snap.id, ...raw }
              ).catch(() => {});
            }
          } else if (!snap.metadata.fromCache && isAdmin && profile) {
            const settingsRef = doc(db, 'systemSettings', 'global');
            getDocFromServer(settingsRef)
              .then((serverSnap) => {
                if (!serverSnap.exists()) {
                  return saveSystemSettings(
                    {
                      uid: profile.uid,
                      displayName: profile.displayName,
                      email: profile.email,
                      username: profile.username,
                      role: profile.role,
                    },
                    DEFAULT_SYSTEM_SETTINGS,
                    null
                  );
                }
                return undefined;
              })
              .catch(() => {});
          }
        },
        (err) => logListenerError(err, OperationType.GET, 'systemSettings/global')
      )
    );

    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          collection(db, 'users'),
          (snap) => {
            if (cancelled) return;
            const loadedUsers = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserProfile, 'id'>) }));
            setUsers(loadedUsers);
            syncAllUsersToLoginDirectory(loadedUsers).catch(() => {});
          },
          (err) => logListenerError(err, OperationType.LIST, 'users')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'userInvites'),
          (snap) => {
            if (cancelled) return;
            setUserInvites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserInvite, 'id'>) })));
          },
          (err) => logListenerError(err, OperationType.LIST, 'userInvites')
        )
      );
    } else {
      setUsers([]);
      setUserInvites([]);
    }

    if (isSuperAdmin) {
      seenPwdReqIdsRef.current = null;
      unsubs.push(
        onSnapshot(
          query(collection(db, 'passwordResetRequests'), orderBy('requestedAt', 'desc'), limit(100)),
          (snap) => {
            if (cancelled) return;
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<PasswordResetRequest, 'id'>),
            }));
            setPasswordResetRequests(list);

            if (seenPwdReqIdsRef.current === null) {
              seenPwdReqIdsRef.current = new Set(list.map((r) => r.id));
            } else {
              const seen = seenPwdReqIdsRef.current;
              list.forEach((req) => {
                if (!seen.has(req.id)) {
                  seen.add(req.id);
                  if (req.status === 'Pending') {
                    showToast(
                      'warning',
                      'Password Reset Request',
                      `User ID "${req.loginId}" is asking for password assistance.`
                    );
                  }
                }
              });
            }
          },
          (err) => logListenerError(err, OperationType.LIST, 'passwordResetRequests')
        )
      );
    } else {
      setPasswordResetRequests([]);
      seenPwdReqIdsRef.current = null;
    }

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser?.uid, profile?.uid, profile?.isActive, isAdmin, isSuperAdmin, assignedProjectsKey, showToast]);

  const accessibleProjects = useMemo(
    () => projects.filter((p) => canAccessProject(p.id)),
    [projects, profile, isAdmin]
  );

  const activeAccessibleProjects = useMemo(
    () => accessibleProjects.filter((p) => p.status === 'Active'),
    [accessibleProjects]
  );

  const canViewAllProjects = useMemo(
    () => computeCanViewAllProjects(isAdmin, profile, accessibleProjects.length),
    [isAdmin, profile, accessibleProjects.length]
  );

  // Restore user's saved project preference & strictly enforce assigned project scope
  useEffect(() => {
    if (!profile) {
      setPrefRestoredUid(null);
      return;
    }
    if (!projectsReady) return;

    if (prefRestoredUid !== profile.uid) {
      let localPref: string | null = null;
      try {
        localPref = localStorage.getItem(`erp_pref_project_${profile.uid}`);
      } catch {
        localPref = null;
      }
      const nextId = resolveRestoredProjectId({
        savedProjectId: profile.preferredProjectId,
        localProjectId: localPref,
        canViewAllProjects,
        accessibleProjects,
      });
      setSelectedProjectIdState(nextId);
      setPrefRestoredUid(profile.uid);
      return;
    }

    if (!canViewAllProjects) {
      const onlyProjectId = accessibleProjects[0]?.id || '';
      if (selectedProjectId !== onlyProjectId) {
        setSelectedProjectIdState(onlyProjectId);
      }
    } else if (
      selectedProjectId !== 'ALL' &&
      !accessibleProjects.some((p) => p.id === selectedProjectId)
    ) {
      setSelectedProjectIdState('ALL');
    }
  }, [profile, projectsReady, accessibleProjects, canViewAllProjects, prefRestoredUid, selectedProjectId]);

  const setSelectedProjectId = useCallback(
    (projectId: string) => {
      if (projectId === 'ALL' && !canViewAllProjects) return;
      if (projectId !== 'ALL' && !canAccessProject(projectId)) return;
      setSelectedProjectIdState(projectId);
      savePreferredProject(projectId);
    },
    [canViewAllProjects, canAccessProject, savePreferredProject]
  );

  const accessibleProjectIdsKey = useMemo(
    () => accessibleProjects.map((p) => p.id).sort().join(','),
    [accessibleProjects]
  );

  // Phase 2: Project-scoped realtime operational listeners
  useEffect(() => {
    if (!firebaseUser || !profile?.isActive || !projectsReady) {
      return;
    }
    if (prefRestoredUid !== profile.uid) {
      return;
    }

    // Immediately purge stale cross-project state prior to re-subscribing
    setPurchaseOrders([]);
    setStockReceipts([]);
    setStockIssues([]);
    setStockReturns([]);
    setInventoryBalances([]);
    setReorderSettings([]);
    setDocuments([]);
    setAuditLogs([]);
    setProjectSettingsMap({});
    setDataError(null);

    const hasGlobalRead = isAdmin || Boolean(profile.assignedProjects?.includes('ALL'));
    let mode: 'GLOBAL' | 'SINGLE' | 'MULTI' | 'NONE' = 'NONE';
    let targetProjectIds: string[] = [];

    if (selectedProjectId && selectedProjectId !== 'ALL') {
      if (canAccessProject(selectedProjectId)) {
        mode = 'SINGLE';
        targetProjectIds = [selectedProjectId];
      }
    } else if (selectedProjectId === 'ALL' && canViewAllProjects) {
      if (hasGlobalRead) {
        mode = 'GLOBAL';
      } else if (accessibleProjects.length > 0) {
        mode = 'MULTI';
        targetProjectIds = accessibleProjects.map((p) => p.id);
      }
    }

    if (mode === 'NONE') {
      setDataLoading(false);
      return;
    }

    let cancelled = false;
    setDataLoading(true);
    const settled = new Set<string>();
    const expectedKeys = [
      'purchaseOrders',
      'stockReceipts',
      'stockIssues',
      'stockReturns',
      'inventoryBalances',
      'reorderSettings',
      'auditLogs',
      'documents',
      'projectSettings',
    ];

    const markSettled = (key: string) => {
      if (cancelled) return;
      settled.add(key);
      if (settled.size >= expectedKeys.length) {
        setDataLoading(false);
      }
    };

    const handleErr = (key: string, op: OperationType, err: unknown) => {
      if (cancelled) return;
      const msg = logListenerError(err, op, key);
      setDataError((prev) => (prev ? `${prev}; ${msg}` : msg));
      markSettled(key);
    };

    const unsubs: (() => void)[] = [];

    const subscribeScoped = <T extends { id: string }>(
      colName: string,
      sortFn: ((a: T, b: T) => number) | null,
      onRows: (rows: T[]) => void,
      options?: {
        forceGlobal?: boolean;
        opPath?: string;
        orderByField?: string;
        limitCount?: number;
        filterFn?: (row: T) => boolean;
      }
    ) => {
      const mapDoc = (d: QueryDocumentSnapshot<DocumentData>): T => ({
        id: d.id,
        ...(d.data() as Omit<T, 'id'>),
      }) as T;

      const finishRows = (docs: QueryDocumentSnapshot<DocumentData>[]): T[] => {
        let rows = docs.map(mapDoc);
        if (options?.filterFn) rows = rows.filter(options.filterFn);
        if (sortFn) rows.sort(sortFn);
        return rows;
      };

      if (options?.forceGlobal || mode === 'GLOBAL') {
        const qRef = options?.orderByField && options?.limitCount
          ? query(collection(db, colName), orderBy(options.orderByField, 'desc'), limit(options.limitCount))
          : options?.limitCount
          ? query(collection(db, colName), limit(options.limitCount))
          : collection(db, colName);
        unsubs.push(
          onSnapshot(
            qRef,
            (snap) => {
              if (cancelled) return;
              onRows(finishRows(snap.docs));
              markSettled(colName);
            },
            (err) => handleErr(colName, OperationType.LIST, err)
          )
        );
        return;
      }

      if (mode === 'SINGLE') {
        const pid = targetProjectIds[0];
        const qRef = options?.limitCount
          ? query(collection(db, colName), where('projectId', '==', pid), limit(options.limitCount))
          : query(collection(db, colName), where('projectId', '==', pid));
        unsubs.push(
          onSnapshot(
            qRef,
            (snap) => {
              if (cancelled) return;
              onRows(finishRows(snap.docs));
              markSettled(colName);
            },
            (err) => handleErr(colName, OperationType.LIST, err)
          )
        );
        return;
      }

      // MULTI mode for multi-project non-admin users: chunk into <=30 IDs per Firestore 'in' limit
      const chunks = chunkArray(targetProjectIds, 30);
      const chunkMaps = chunks.map(() => new Map<string, T>());
      const chunkSettled = new Set<number>();

      chunks.forEach((chunk, chunkIdx) => {
        const qRef = options?.limitCount
          ? query(collection(db, colName), where('projectId', 'in', chunk), limit(options.limitCount))
          : query(collection(db, colName), where('projectId', 'in', chunk));
        unsubs.push(
          onSnapshot(
            qRef,
            (snap) => {
              if (cancelled) return;
              const m = new Map<string, T>();
              finishRows(snap.docs).forEach((row) => m.set(row.id, row));
              chunkMaps[chunkIdx] = m;
              chunkSettled.add(chunkIdx);

              const merged = new Map<string, T>();
              chunkMaps.forEach((cm) => cm.forEach((val, key) => merged.set(key, val)));
              const rows = Array.from(merged.values());
              if (sortFn) rows.sort(sortFn);
              onRows(rows);
              if (chunkSettled.size >= chunks.length) {
                markSettled(colName);
              }
            },
            (err) => {
              chunkSettled.add(chunkIdx);
              handleErr(options?.opPath || colName, OperationType.LIST, err);
            }
          )
        );
      });
    };

    subscribeScoped<PurchaseOrderLine>(
      'purchaseOrders',
      (a, b) => Number(a.serialNo) - Number(b.serialNo),
      setPurchaseOrders
    );

    subscribeScoped<StockReceipt>(
      'stockReceipts',
      (a, b) => Number(a.serialNo) - Number(b.serialNo),
      setStockReceipts
    );

    subscribeScoped<StockIssue>(
      'stockIssues',
      (a, b) => Number(a.serialNo) - Number(b.serialNo),
      setStockIssues
    );

    subscribeScoped<StockReturn>(
      'stockReturns',
      (a, b) => Number(a.serialNo) - Number(b.serialNo),
      setStockReturns
    );

    subscribeScoped<InventoryBalance>(
      'inventoryBalances',
      (a, b) => a.itemCode.localeCompare(b.itemCode),
      setInventoryBalances
    );

    subscribeScoped<ReorderSetting>('reorderSettings', null, setReorderSettings);

    subscribeScoped<ErpDocument>(
      'documents',
      (a, b) => toTimestampMs(b.uploadedAt) - toTimestampMs(a.uploadedAt),
      setDocuments,
      {
        filterFn: (d) =>
          !(
            d.storageMode === 'FIRESTORE' &&
            (d.chunkCount ?? 0) === 0 &&
            d.isCurrent === false &&
            !d.deduplicatedFromDocId
          ),
      }
    );

    // Admins retain bounded global auditLog read so recent logs stay visible without unbounded history reads
    subscribeScoped<AuditLog>(
      'auditLogs',
      (a, b) => toTimestampMs(b.timestamp) - toTimestampMs(a.timestamp),
      setAuditLogs,
      {
        forceGlobal: isAdmin,
        orderByField: 'timestamp',
        limitCount: 500,
      }
    );

    if (mode === 'SINGLE') {
      const pid = targetProjectIds[0];
      unsubs.push(
        onSnapshot(
          doc(db, 'projectSettings', pid),
          (snap) => {
            if (cancelled) return;
            if (snap.exists()) {
              setProjectSettingsMap({
                [pid]: { id: snap.id, ...(snap.data() as Omit<ProjectSetting, 'id'>) },
              });
            } else {
              setProjectSettingsMap({});
            }
            markSettled('projectSettings');
          },
          (err) => {
            if (cancelled) return;
            logListenerError(err, OperationType.GET, `projectSettings/${pid}`);
            markSettled('projectSettings');
          }
        )
      );
    } else {
      subscribeScoped<ProjectSetting>(
        'projectSettings',
        null,
        (rows) => {
          const map: Record<string, ProjectSetting> = {};
          rows.forEach((r) => {
            map[r.projectId || r.id] = r;
          });
          setProjectSettingsMap(map);
        },
        { forceGlobal: mode === 'GLOBAL' }
      );
    }

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [
    firebaseUser?.uid,
    profile?.uid,
    profile?.isActive,
    isAdmin,
    canViewAllProjects,
    selectedProjectId,
    projectsReady,
    prefRestoredUid,
    assignedProjectsKey,
    accessibleProjectIdsKey,
  ]);

  // Check persistent one-time legacy 17-0002 migration state from Firestore
  useEffect(() => {
    if (!firebaseUser || !profile?.isActive || !isAdmin) {
      setLegacyMigrationStatus('loading');
      return;
    }
    let cancelled = false;
    setLegacyMigrationStatus('loading');
    fetchLegacyConsolidationState()
      .then((alreadyConsolidated) => {
        if (!cancelled) {
          setLegacyMigrationStatus(alreadyConsolidated ? 'done' : 'pending');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLegacyMigrationStatus('pending');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [firebaseUser?.uid, profile?.uid, profile?.isActive, isAdmin]);

  // Automatic Admin reconciliation:
  // - One-time legacy "17-0002" consolidation into CEM17-0002 (never re-runs once persisted in /systemSettings/migrations)
  // - Ongoing same-projectId projectCode/projectName metadata sync after SuperAdmin project edits
  useEffect(() => {
    if (
      !firebaseUser ||
      !profile?.isActive ||
      !isAdmin ||
      !projectsReady ||
      dataLoading ||
      projects.length === 0 ||
      legacyMigrationStatus === 'loading'
    ) {
      return;
    }

    const actor = {
      uid: profile.uid,
      displayName: profile.displayName,
      email: profile.email,
      username: profile.username,
      role: profile.role,
    };

    const migrationAlreadyDone = legacyMigrationStatus === 'done';
    const activeLegacyCodes = migrationAlreadyDone ? [] : [...DEFAULT_LEGACY_PROJECT_CODES];
    const deleteDuplicates = !migrationAlreadyDone && profile.role === 'SUPER_ADMIN';
    const canonicalProject = findCanonicalTargetProject(projects, CANONICAL_SINGLE_PROJECT_CODE);

    const detection = detectLegacyOrStaleProjectRecords({
      projects,
      purchaseOrders,
      stockReceipts,
      stockIssues,
      stockReturns,
      inventoryBalances,
      reorderSettings,
      documents,
      projectSettingsMap,
      legacyCodes: activeLegacyCodes,
      canonicalCode: CANONICAL_SINGLE_PROJECT_CODE,
    });

    if (detection.needsSync && detection.signature && !attemptedProjectSyncSigsRef.current.has(detection.signature)) {
      attemptedProjectSyncSigsRef.current.add(detection.signature);
      const targetsToSync = detection.mismatchProjectIds
        .map((id) => projects.find((p) => p.id === id))
        .filter((p): p is Project => Boolean(p));

      Promise.all(
        targetsToSync.map(async (targetProj) => {
          const isCanonical = Boolean(canonicalProject && targetProj.id === canonicalProject.id);
          const res = await syncAndConsolidateProjectRecords(actor, targetProj, {
            legacyCodes: !migrationAlreadyDone && isCanonical ? [...DEFAULT_LEGACY_PROJECT_CODES] : [],
            deleteDuplicateProjects: Boolean(!migrationAlreadyDone && isCanonical && deleteDuplicates),
          });
          if (isCanonical && (res.updatedRecords > 0 || res.deletedDuplicateProjects > 0)) {
            showToast(
              'success',
              'Project Records Consolidated',
              `Transferred and synced ${res.updatedRecords} record(s) into ${targetProj.projectCode}.`
            );
          }
          return res;
        })
      )
        .then(async () => {
          if (!migrationAlreadyDone) {
            const hasRemainingLegacyProj = projects.some((p) =>
              (DEFAULT_LEGACY_PROJECT_CODES as readonly string[]).includes(p.projectCode.toUpperCase())
            );
            if (profile.role === 'SUPER_ADMIN' || !hasRemainingLegacyProj) {
              await markLegacyConsolidationDone(actor);
              setLegacyMigrationStatus('done');
            }
          }
        })
        .catch((err) => {
          console.error('Project record reconciliation error:', err);
        });
      return;
    }

    if (!migrationAlreadyDone && canonicalProject) {
      const startupKey = `${profile.uid}::${canonicalProject.id}`;
      if (startupConsolidationRef.current !== startupKey) {
        startupConsolidationRef.current = startupKey;
        syncAndConsolidateProjectRecords(actor, canonicalProject, {
          legacyCodes: [...DEFAULT_LEGACY_PROJECT_CODES],
          deleteDuplicateProjects: deleteDuplicates,
        })
          .then(async (res) => {
            if (res.updatedRecords > 0 || res.deletedDuplicateProjects > 0) {
              showToast(
                'success',
                'Project Records Consolidated',
                `Transferred and synced ${res.updatedRecords} record(s) into ${canonicalProject.projectCode}.`
              );
            }
            const hasRemainingLegacyProj = projects.some((p) =>
              (DEFAULT_LEGACY_PROJECT_CODES as readonly string[]).includes(p.projectCode.toUpperCase())
            );
            if (profile.role === 'SUPER_ADMIN' || !hasRemainingLegacyProj) {
              await markLegacyConsolidationDone(actor);
              setLegacyMigrationStatus('done');
            }
          })
          .catch((err) => {
            console.error('Legacy project consolidation error:', err);
          });
      }
    } else if (!migrationAlreadyDone) {
      const hasRemainingLegacyProj = projects.some((p) =>
        (DEFAULT_LEGACY_PROJECT_CODES as readonly string[]).includes(p.projectCode.toUpperCase())
      );
      if (!hasRemainingLegacyProj) {
        markLegacyConsolidationDone(actor)
          .then(() => setLegacyMigrationStatus('done'))
          .catch((err) => {
            console.error('Unable to mark legacy migration state:', err);
          });
      }
    }
  }, [
    firebaseUser,
    profile,
    isAdmin,
    projectsReady,
    dataLoading,
    legacyMigrationStatus,
    projects,
    purchaseOrders,
    stockReceipts,
    stockIssues,
    stockReturns,
    inventoryBalances,
    reorderSettings,
    documents,
    projectSettingsMap,
    showToast,
  ]);

  const activeProjectSetting = useMemo<ProjectSetting | null>(() => {
    if (!selectedProjectId || selectedProjectId === 'ALL') return null;
    return projectSettingsMap[selectedProjectId] || null;
  }, [selectedProjectId, projectSettingsMap]);

  const effectiveSettings = useMemo<SystemSettings>(() => {
    const base: SystemSettings = {
      ...systemSettings,
      companyName: resolveCompanyName(systemSettings.companyName),
    };
    if (!activeProjectSetting) return base;
    return {
      ...base,
      defaultVatPercent: activeProjectSetting.defaultVatPercent,
      expiryWarningDays: activeProjectSetting.expiryWarningDays,
    };
  }, [systemSettings, activeProjectSetting]);

  const filterByScope = useCallback(
    <T extends { projectId: string }>(rows: T[]): T[] => {
      return rows.filter((r) => {
        if (!canAccessProject(r.projectId)) return false;
        if (selectedProjectId !== 'ALL' && r.projectId !== selectedProjectId) return false;
        return true;
      });
    },
    [canAccessProject, selectedProjectId]
  );

  const scopedPOs = useMemo(() => filterByScope(purchaseOrders), [purchaseOrders, filterByScope]);
  const scopedReceipts = useMemo(() => filterByScope(stockReceipts), [stockReceipts, filterByScope]);
  const scopedIssues = useMemo(() => filterByScope(stockIssues), [stockIssues, filterByScope]);
  const scopedReturns = useMemo(() => filterByScope(stockReturns), [stockReturns, filterByScope]);
  const scopedBalances = useMemo(() => filterByScope(inventoryBalances), [inventoryBalances, filterByScope]);
  const scopedDocs = useMemo(() => filterByScope(documents), [documents, filterByScope]);
  const scopedReorders = useMemo(() => filterByScope(reorderSettings), [reorderSettings, filterByScope]);

  const enrichedInventory = useMemo<EnrichedInventoryRow[]>(() => {
    const reorderMap = new Map<string, number>();
    for (const ro of scopedReorders) {
      reorderMap.set(`${ro.projectId}__${ro.itemCode}`, ro.reorderLevel);
    }
    const itemDefaultReorder = new Map<string, number>();
    for (const itm of stockItems) {
      itemDefaultReorder.set(itm.itemCode, itm.defaultReorderLevel);
    }

    const poOrderByBatch = new Map<string, number>();
    const poOrderByPoItem = new Map<string, number>();
    for (const po of scopedPOs) {
      const batchKey = `${po.projectId}__${po.itemCode}__${po.poNumber}__${round2(po.unitPrice)}`;
      poOrderByBatch.set(batchKey, round2((poOrderByBatch.get(batchKey) || 0) + po.poOrderQty));
      const poKey = `${po.projectId}__${po.itemCode}__${po.poNumber}`;
      poOrderByPoItem.set(poKey, round2((poOrderByPoItem.get(poKey) || 0) + po.poOrderQty));
    }

    const projectItemBalanceTotals = new Map<string, number>();
    for (const bal of scopedBalances) {
      const k = `${bal.projectId}__${bal.itemCode}`;
      projectItemBalanceTotals.set(k, round2((projectItemBalanceTotals.get(k) || 0) + bal.balanceQty));
    }

    return scopedBalances.map((bal, index) => {
      const key = `${bal.projectId}__${bal.itemCode}`;
      const reorderLevel = reorderMap.get(key) ?? itemDefaultReorder.get(bal.itemCode) ?? 0;
      const projectItemTotal = projectItemBalanceTotals.get(key) ?? bal.balanceQty;
      const batchKey = `${bal.projectId}__${bal.itemCode}__${bal.poNumber}__${round2(bal.unitPrice)}`;
      const poKey = `${bal.projectId}__${bal.itemCode}__${bal.poNumber}`;
      const totalPoOrderQty = poOrderByBatch.get(batchKey) ?? poOrderByPoItem.get(poKey) ?? bal.stockInTotalQty;

      let reorderStatus: ReorderStatus = 'Normal';
      if (bal.balanceQty <= 0) {
        reorderStatus = 'Out of Stock';
      } else if (reorderLevel > 0 && projectItemTotal <= reorderLevel) {
        reorderStatus = 'Low Stock';
      }

      const orderNowQty =
        reorderLevel > 0 && projectItemTotal < reorderLevel ? round2(reorderLevel - projectItemTotal) : 0;

      const rowSetting = projectSettingsMap[bal.projectId];
      const warningDays = rowSetting?.expiryWarningDays ?? effectiveSettings.expiryWarningDays ?? 30;
      const expiryState = getExpiryState(bal.expiryDate, warningDays);

      return {
        ...bal,
        serialNo: index + 1,
        totalPoOrderQty,
        reorderLevel,
        reorderStatus,
        orderNowQty,
        expiryState,
      };
    });
  }, [scopedBalances, scopedPOs, scopedReorders, stockItems, projectSettingsMap, effectiveSettings.expiryWarningDays]);

  const scopedAuditLogs = useMemo(
    () =>
      filterAuditLogsByProject({
        auditLogs,
        selectedProjectId,
        isAdmin,
        projects,
        accessibleProjects,
        purchaseOrders: scopedPOs,
        stockReceipts: scopedReceipts,
        stockIssues: scopedIssues,
        stockReturns: scopedReturns,
        documents: scopedDocs,
        reorderSettings: scopedReorders,
      }),
    [
      auditLogs,
      selectedProjectId,
      isAdmin,
      projects,
      accessibleProjects,
      scopedPOs,
      scopedReceipts,
      scopedIssues,
      scopedReturns,
      scopedDocs,
      scopedReorders,
    ]
  );

  const suppliers = useMemo<SupplierRecord[]>(() => {
    const byName = new Map<string, SupplierRecord>();
    let maxCodeNum = 0;

    for (const sup of rawSuppliers) {
      const key = sup.supplierName.trim().toLowerCase();
      if (!key) continue;
      byName.set(key, sup);
      const match = /^SUP-(\d+)$/i.exec((sup.supplierCode || '').trim());
      if (match) {
        const n = Number(match[1]);
        if (Number.isFinite(n) && n > maxCodeNum) maxCodeNum = n;
      }
    }

    const addVirtualIfMissing = (rawName: string) => {
      const clean = rawName.trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (byName.has(key)) return;
      maxCodeNum += 1;
      byName.set(key, {
        id: makeSupplierDocId(clean),
        supplierCode: `SUP-${String(maxCodeNum).padStart(3, '0')}`,
        supplierName: clean,
        contactPerson: '',
        phone: '',
        email: '',
        status: 'Active',
        isVirtual: true,
      });
    };

    for (const name of systemSettings.suppliers || []) {
      addVirtualIfMissing(name);
    }
    for (const po of purchaseOrders) {
      if (canAccessProject(po.projectId) && po.supplierName) {
        addVirtualIfMissing(po.supplierName);
      }
    }

    return Array.from(byName.values()).sort((a, b) => a.supplierName.localeCompare(b.supplierName));
  }, [rawSuppliers, systemSettings.suppliers, purchaseOrders, canAccessProject]);

  const metrics = useMemo<DashboardMetrics>(() => {
    const scopedProjectsCount =
      selectedProjectId === 'ALL'
        ? accessibleProjects.length
        : accessibleProjects.filter((p) => p.id === selectedProjectId).length;
    const poGroups = groupPurchaseOrders(scopedPOs);
    const uniqueItemKeys = new Set(enrichedInventory.map((b) => `${b.projectId}__${b.itemCode}`));
    const projectMaterialCodes = new Set([
      ...scopedPOs.map((po) => po.itemCode),
      ...scopedReceipts.map((r) => r.itemCode),
      ...enrichedInventory.map((b) => b.itemCode),
    ]);
    const totalRegisteredMaterials =
      selectedProjectId === 'ALL' ? stockItems.length : projectMaterialCodes.size;

    const totalMaterialReceivedQty = round2(scopedReceipts.reduce((s, r) => s + r.stockInQty, 0));
    const totalStockInQty = round2(enrichedInventory.reduce((s, r) => s + r.stockInTotalQty, 0));
    const totalStockOutQty = round2(enrichedInventory.reduce((s, r) => s + r.netStockOutQty, 0));
    const availableStockBalance = round2(enrichedInventory.reduce((s, r) => s + r.balanceQty, 0));
    const totalInventoryValue = round2(
      enrichedInventory
        .filter((r) => r.balanceQty > 0)
        .reduce((s, r) => s + r.inventoryValue, 0)
    );
    const totalStockOutValue = round2(
      scopedIssues.reduce((s, iss) => {
        const returned = iss.returnedQty || 0;
        const netIssuedQty = Math.max(0, round2(iss.stockOutQty - returned));
        const netVal =
          returned > 0
            ? round2(netIssuedQty * iss.unitPrice)
            : round2(iss.totalAmount ?? netIssuedQty * iss.unitPrice);
        return s + netVal;
      }, 0)
    );

    const totalPurchaseOrderValueInclVat = round2(scopedPOs.reduce((s, po) => s + po.grandTotalAmount, 0));
    const totalPurchaseOrderValueExclVat = round2(scopedPOs.reduce((s, po) => s + po.totalAmount, 0));
    const totalPurchaseOrderVatValue = round2(
      Math.max(0, totalPurchaseOrderValueInclVat - totalPurchaseOrderValueExclVat)
    );
    const totalPurchaseOrderValue = totalPurchaseOrderValueInclVat;

    const totalSuppliersCount = suppliers.length;
    const activeSuppliersCount = suppliers.filter((s) => s.status === 'Active').length;

    const pendingPOs = poGroups.filter((po) => po.poStatus === 'Pending').length;
    const partiallyReceivedPOs = poGroups.filter((po) => po.poStatus === 'Partially Received').length;
    const fullyReceivedPOs = poGroups.filter((po) => po.poStatus === 'Fully Received').length;

    const lowStockItems = enrichedInventory.filter((r) => r.reorderStatus === 'Low Stock').length;
    const outOfStockItems = enrichedInventory.filter((r) => r.reorderStatus === 'Out of Stock').length;
    const expiredMaterials = enrichedInventory.filter((r) => r.expiryState === 'expired' && r.balanceQty > 0).length;
    const nearExpiryMaterials = enrichedInventory.filter((r) => r.expiryState === 'near' && r.balanceQty > 0).length;
    const reorderAlerts = enrichedInventory.filter((r) => r.orderNowQty > 0 || r.reorderStatus !== 'Normal').length;

    return {
      totalProjects: scopedProjectsCount,
      totalRegisteredMaterials,
      totalPurchaseOrders: poGroups.length,
      totalPoLines: scopedPOs.length,
      totalInventoryItems: uniqueItemKeys.size,
      totalMaterialReceivedQty,
      totalReceiptsCount: scopedReceipts.length,
      totalStockInQty,
      totalStockOutQty,
      availableStockBalance,
      totalInventoryValue,
      totalStockOutValue,
      totalPurchaseOrderValue,
      totalPurchaseOrderValueInclVat,
      totalPurchaseOrderValueExclVat,
      totalPurchaseOrderVatValue,
      totalSuppliersCount,
      activeSuppliersCount,
      pendingPOs,
      partiallyReceivedPOs,
      fullyReceivedPOs,
      lowStockItems,
      outOfStockItems,
      expiredMaterials,
      nearExpiryMaterials,
      reorderAlerts,
    };
  }, [
    enrichedInventory,
    scopedPOs,
    scopedReceipts,
    scopedIssues,
    accessibleProjects,
    selectedProjectId,
    stockItems.length,
    suppliers,
  ]);

  const pendingPasswordRequests = useMemo(
    () => passwordResetRequests.filter((r) => r.status === 'Pending'),
    [passwordResetRequests]
  );

  return (
    <ErpDataContext.Provider
      value={{
        dataLoading,
        dataError,
        selectedProjectId,
        setSelectedProjectId,
        canViewAllProjects,
        projects,
        accessibleProjects,
        activeAccessibleProjects,
        suppliers,
        stockItems,
        purchaseOrders: scopedPOs,
        stockReceipts: scopedReceipts,
        stockIssues: scopedIssues,
        stockReturns: scopedReturns,
        inventoryBalances: scopedBalances,
        enrichedInventory,
        reorderSettings: scopedReorders,
        auditLogs,
        scopedAuditLogs,
        documents: scopedDocs,
        users,
        userInvites,
        passwordResetRequests,
        pendingPasswordRequests,
        systemSettings,
        projectSettingsMap,
        activeProjectSetting,
        effectiveSettings,
        metrics,
      }}
    >
      {children}
    </ErpDataContext.Provider>
  );
};

export function useErpData(): ErpDataContextValue {
  const ctx = useContext(ErpDataContext);
  if (!ctx) throw new Error('useErpData must be used within ErpDataProvider');
  return ctx;
}
