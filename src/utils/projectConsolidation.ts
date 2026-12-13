import {
  ErpDocument,
  InventoryBalance,
  Project,
  ProjectSetting,
  PurchaseOrderLine,
  ReorderSetting,
  StockIssue,
  StockReceipt,
  StockReturn,
} from '../types/erp';
import { round2 } from './formatters';

export const DEFAULT_LEGACY_PROJECT_CODES = ['17-0002'] as const;
export const CANONICAL_SINGLE_PROJECT_CODE = 'CEM17-0002';

export function normalizeProjectCode(code?: string): string {
  return (code || '').trim().toUpperCase();
}

export function findCanonicalTargetProject(
  projects: Project[],
  targetCode: string = CANONICAL_SINGLE_PROJECT_CODE
): Project | null {
  if (!projects.length) return null;
  const cleanTarget = normalizeProjectCode(targetCode);
  const exact = projects.find((p) => normalizeProjectCode(p.projectCode) === cleanTarget);
  if (exact) return exact;
  if (projects.length === 1) return projects[0];
  return null;
}

export interface ProjectConsolidationDetection {
  needsSync: boolean;
  signature: string;
  targetProject: Project | null;
  mismatchProjectIds: string[];
  sourceProjectIds: string[];
}

export function detectLegacyOrStaleProjectRecords(params: {
  projects: Project[];
  purchaseOrders: PurchaseOrderLine[];
  stockReceipts: StockReceipt[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  inventoryBalances: InventoryBalance[];
  reorderSettings: ReorderSetting[];
  documents: ErpDocument[];
  projectSettingsMap?: Record<string, ProjectSetting>;
  legacyCodes?: readonly string[];
  canonicalCode?: string;
}): ProjectConsolidationDetection {
  const legacyCodes = (params.legacyCodes || DEFAULT_LEGACY_PROJECT_CODES).map(normalizeProjectCode);
  const legacySet = new Set(legacyCodes);
  const canonicalTarget = findCanonicalTargetProject(
    params.projects,
    params.canonicalCode || CANONICAL_SINGLE_PROJECT_CODE
  );

  const projectById = new Map<string, Project>(params.projects.map((p) => [p.id, p]));
  const sourceProjectIds = canonicalTarget
    ? params.projects
        .filter(
          (p) =>
            p.id !== canonicalTarget.id && legacySet.has(normalizeProjectCode(p.projectCode))
        )
        .map((p) => p.id)
    : [];
  const sourceProjectIdSet = new Set(sourceProjectIds);
  const mismatchSet = new Set<string>();
  const issueTags = new Set<string>();

  sourceProjectIds.forEach((oldId) => {
    if (canonicalTarget) {
      mismatchSet.add(canonicalTarget.id);
      issueTags.add(`dup:${oldId}->${canonicalTarget.id}`);
    }
  });

  const checkRow = (col: string, row: { id: string; projectId: string; projectCode: string; projectName?: string }) => {
    const rowCode = normalizeProjectCode(row.projectCode);
    if (canonicalTarget && (sourceProjectIdSet.has(row.projectId) || legacySet.has(rowCode))) {
      if (normalizeProjectCode(canonicalTarget.projectCode) !== rowCode || row.projectId !== canonicalTarget.id) {
        mismatchSet.add(canonicalTarget.id);
        issueTags.add(`${col}:${row.id}:${row.projectId}:${rowCode}->${canonicalTarget.id}:${canonicalTarget.projectCode}`);
        return;
      }
    }

    const ownerProj = projectById.get(row.projectId);
    if (ownerProj) {
      const ownerCode = normalizeProjectCode(ownerProj.projectCode);
      if (rowCode !== ownerCode) {
        mismatchSet.add(ownerProj.id);
        issueTags.add(`${col}:${row.id}:${rowCode}->${ownerProj.projectCode}`);
        return;
      }
      if (
        col === 'documents' &&
        ownerProj.projectName &&
        (row.projectName || '').trim() !== ownerProj.projectName.trim()
      ) {
        mismatchSet.add(ownerProj.id);
        issueTags.add(`documents:name:${row.id}->${ownerProj.id}`);
      }
    }
  };

  params.purchaseOrders.forEach((r) => checkRow('purchaseOrders', r));
  params.stockReceipts.forEach((r) => checkRow('stockReceipts', r));
  params.stockIssues.forEach((r) => checkRow('stockIssues', r));
  params.stockReturns.forEach((r) => checkRow('stockReturns', r));
  params.inventoryBalances.forEach((r) => checkRow('inventoryBalances', r));
  params.reorderSettings.forEach((r) => checkRow('reorderSettings', r));
  params.documents.forEach((r) => checkRow('documents', r));

  if (params.projectSettingsMap) {
    Object.values(params.projectSettingsMap).forEach((ps) => {
      const psCode = normalizeProjectCode(ps.projectCode);
      if (canonicalTarget && (sourceProjectIdSet.has(ps.projectId) || legacySet.has(psCode))) {
        mismatchSet.add(canonicalTarget.id);
        issueTags.add(`projectSettings:${ps.projectId}`);
      } else {
        const ownerProj = projectById.get(ps.projectId);
        if (ownerProj && psCode !== normalizeProjectCode(ownerProj.projectCode)) {
          mismatchSet.add(ownerProj.id);
          issueTags.add(`projectSettings:${ps.projectId}:${psCode}->${ownerProj.projectCode}`);
        }
      }
    });
  }

  const mismatchProjectIds = Array.from(mismatchSet).sort();
  const sortedTags = Array.from(issueTags).sort();

  return {
    needsSync: mismatchProjectIds.length > 0,
    signature: sortedTags.join('|'),
    targetProject: canonicalTarget,
    mismatchProjectIds,
    sourceProjectIds,
  };
}

export interface DashboardProjectDistributionPoint {
  projectId: string;
  projectCode: string;
  balanceQty: number;
  value: number;
}

export function buildDashboardProjectDistribution(
  inventoryRows: Pick<InventoryBalance, 'projectId' | 'projectCode' | 'balanceQty' | 'inventoryValue'>[],
  accessibleProjects: Pick<Project, 'id' | 'projectCode'>[]
): DashboardProjectDistributionPoint[] {
  const codeById = new Map<string, string>(
    accessibleProjects.map((p) => [p.id, p.projectCode])
  );
  const map = new Map<string, DashboardProjectDistributionPoint>();

  for (const row of inventoryRows) {
    const key = (row.projectId || '').trim() || normalizeProjectCode(row.projectCode) || 'UNKNOWN';
    const resolvedCode = codeById.get(row.projectId) || row.projectCode || key;
    const entry = map.get(key) || {
      projectId: row.projectId,
      projectCode: resolvedCode,
      balanceQty: 0,
      value: 0,
    };
    entry.balanceQty = round2(entry.balanceQty + (Number(row.balanceQty) || 0));
    entry.value = round2(entry.value + (Number(row.inventoryValue) || 0));
    map.set(key, entry);
  }

  return Array.from(map.values());
}

export function mergeInventoryBalancesForTransfer(
  target: Pick<
    InventoryBalance,
    'unitPrice' | 'stockInTotalQty' | 'grossStockOutQty' | 'acceptedReturnQty' | 'expiryDate'
  >,
  incoming: Pick<
    InventoryBalance,
    'stockInTotalQty' | 'grossStockOutQty' | 'acceptedReturnQty' | 'expiryDate'
  >
): {
  stockInTotalQty: number;
  grossStockOutQty: number;
  acceptedReturnQty: number;
  netStockOutQty: number;
  balanceQty: number;
  inventoryValue: number;
  expiryDate: string;
} {
  const stockInTotalQty = round2(
    (Number(target.stockInTotalQty) || 0) + (Number(incoming.stockInTotalQty) || 0)
  );
  const grossStockOutQty = round2(
    (Number(target.grossStockOutQty) || 0) + (Number(incoming.grossStockOutQty) || 0)
  );
  const acceptedReturnQty = round2(
    (Number(target.acceptedReturnQty) || 0) + (Number(incoming.acceptedReturnQty) || 0)
  );
  const netStockOutQty = round2(Math.max(0, grossStockOutQty - acceptedReturnQty));
  const balanceQty = round2(Math.max(0, stockInTotalQty - netStockOutQty));
  const inventoryValue = round2(balanceQty * (Number(target.unitPrice) || 0));
  const expiryDate = (target.expiryDate || '').trim() || (incoming.expiryDate || '').trim() || '';

  return {
    stockInTotalQty,
    grossStockOutQty,
    acceptedReturnQty,
    netStockOutQty,
    balanceQty,
    inventoryValue,
    expiryDate,
  };
}
