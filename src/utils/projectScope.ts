import {
  AuditLog,
  ErpDocument,
  Project,
  PurchaseOrderLine,
  ReorderSetting,
  StockIssue,
  StockItem,
  StockReceipt,
  StockReturn,
  UserProfile,
} from '../types/erp';

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function computeCanViewAllProjects(
  isAdmin: boolean,
  profile: Pick<UserProfile, 'assignedProjects'> | null | undefined,
  accessibleProjectsCount: number
): boolean {
  if (isAdmin) return true;
  if (profile?.assignedProjects?.includes('ALL')) return true;
  return accessibleProjectsCount > 1;
}

export function resolveRestoredProjectId(params: {
  savedProjectId?: string | null;
  localProjectId?: string | null;
  canViewAllProjects: boolean;
  accessibleProjects: Pick<Project, 'id'>[];
}): string {
  const { savedProjectId, localProjectId, canViewAllProjects, accessibleProjects } = params;
  const candidate = savedProjectId || localProjectId || '';

  if (!canViewAllProjects) {
    return accessibleProjects[0]?.id || '';
  }

  if (candidate === 'ALL') {
    return 'ALL';
  }

  if (candidate && accessibleProjects.some((p) => p.id === candidate)) {
    return candidate;
  }

  return 'ALL';
}

function matchesProjectRecord(
  log: AuditLog,
  proj: Project,
  projRecordIds: Set<string>,
  codeRegex: RegExp
): boolean {
  const explicitProjectId = (log.projectId || '').trim();
  if (explicitProjectId) {
    return explicitProjectId === proj.id;
  }

  if (projRecordIds.has(log.recordId)) return true;

  const combined = `${log.previousValues || ''} ${log.updatedValues || ''} ${log.reason || ''} ${log.documentRef || ''}`.toUpperCase();
  return codeRegex.test(combined);
}

export function filterAuditLogsByProject(params: {
  auditLogs: AuditLog[];
  selectedProjectId: string;
  isAdmin: boolean;
  projects: Project[];
  accessibleProjects: Project[];
  purchaseOrders: PurchaseOrderLine[];
  stockReceipts: StockReceipt[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  documents: ErpDocument[];
  reorderSettings: ReorderSetting[];
}): AuditLog[] {
  const {
    auditLogs,
    selectedProjectId,
    isAdmin,
    projects,
    accessibleProjects,
    purchaseOrders,
    stockReceipts,
    stockIssues,
    stockReturns,
    documents,
    reorderSettings,
  } = params;

  if (selectedProjectId === 'ALL') {
    if (isAdmin) return auditLogs;
    const accessibleIds = new Set(accessibleProjects.map((p) => p.id));
    if (accessibleIds.size === 0) return [];
    const projMeta = accessibleProjects.map((proj) => {
      const recIds = new Set<string>([proj.id]);
      purchaseOrders.forEach((p) => p.projectId === proj.id && recIds.add(p.id));
      stockReceipts.forEach((r) => r.projectId === proj.id && recIds.add(r.id));
      stockIssues.forEach((i) => i.projectId === proj.id && recIds.add(i.id));
      stockReturns.forEach((rt) => rt.projectId === proj.id && recIds.add(rt.id));
      documents.forEach((d) => d.projectId === proj.id && recIds.add(d.id));
      reorderSettings.forEach((ro) => ro.projectId === proj.id && recIds.add(ro.id));
      const codeRegex = new RegExp(`(^|[^A-Z0-9_-])${escapeRegExp(proj.projectCode.toUpperCase())}($|[^A-Z0-9_-])`);
      return { proj, recIds, codeRegex };
    });

    return auditLogs.filter((log) => {
      if (log.projectId) return accessibleIds.has(log.projectId);
      return projMeta.some(({ proj, recIds, codeRegex }) =>
        matchesProjectRecord(log, proj, recIds, codeRegex)
      );
    });
  }

  const selectedProj = projects.find((p) => p.id === selectedProjectId);
  if (!selectedProj) return [];

  const projRecordIds = new Set<string>([selectedProj.id]);
  purchaseOrders.forEach((p) => p.projectId === selectedProj.id && projRecordIds.add(p.id));
  stockReceipts.forEach((r) => r.projectId === selectedProj.id && projRecordIds.add(r.id));
  stockIssues.forEach((i) => i.projectId === selectedProj.id && projRecordIds.add(i.id));
  stockReturns.forEach((rt) => rt.projectId === selectedProj.id && projRecordIds.add(rt.id));
  documents.forEach((d) => d.projectId === selectedProj.id && projRecordIds.add(d.id));
  reorderSettings.forEach((ro) => ro.projectId === selectedProj.id && projRecordIds.add(ro.id));

  const codeRegex = new RegExp(
    `(^|[^A-Z0-9_-])${escapeRegExp(selectedProj.projectCode.toUpperCase())}($|[^A-Z0-9_-])`
  );

  return auditLogs.filter((log) => matchesProjectRecord(log, selectedProj, projRecordIds, codeRegex));
}

export function filterMaterialsByProject(params: {
  stockItems: StockItem[];
  selectedProjectId: string;
  purchaseOrders: Pick<PurchaseOrderLine, 'projectId' | 'itemCode'>[];
  stockReceipts: Pick<StockReceipt, 'projectId' | 'itemCode'>[];
  inventoryBalances: { projectId: string; itemCode: string }[];
}): StockItem[] {
  const { stockItems, selectedProjectId, purchaseOrders, stockReceipts, inventoryBalances } = params;
  if (selectedProjectId === 'ALL') return stockItems;
  if (!selectedProjectId) return [];

  const projectItemCodes = new Set<string>();
  for (const po of purchaseOrders) {
    if (po.projectId === selectedProjectId) projectItemCodes.add(po.itemCode.toUpperCase());
  }
  for (const rec of stockReceipts) {
    if (rec.projectId === selectedProjectId) projectItemCodes.add(rec.itemCode.toUpperCase());
  }
  for (const bal of inventoryBalances) {
    if (bal.projectId === selectedProjectId) projectItemCodes.add(bal.itemCode.toUpperCase());
  }

  return stockItems.filter(
    (item) =>
      item.projectId === selectedProjectId ||
      projectItemCodes.has(item.itemCode.toUpperCase())
  );
}
