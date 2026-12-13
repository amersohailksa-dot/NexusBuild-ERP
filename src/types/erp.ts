import { Timestamp } from 'firebase/firestore';

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'STORE_MANAGER' | 'VIEWER';

export type ModuleKey =
  | 'dashboard'
  | 'stockUpdate'
  | 'stockOut'
  | 'inventoryList'
  | 'globalSearch'
  | 'documents'
  | 'suppliers'
  | 'reports'
  | 'auditLog'
  | 'userManagement'
  | 'settings';

export type GranularModuleKey = ModuleKey | 'projects' | 'purchaseOrders';
export type PermissionAction = 'view' | 'add' | 'edit' | 'delete' | 'manage';
export type ModuleActionFlags = Record<PermissionAction, boolean>;
export type ModuleCrudMatrix = Partial<Record<GranularModuleKey, ModuleActionFlags>>;

export type ProjectStatus = 'Active' | 'Inactive' | 'On Hold' | 'Completed';
export type SupplierStatus = 'Active' | 'Inactive';
export type POStatus = 'Pending' | 'Partially Received' | 'Fully Received';
export type ReturnCondition = 'Good / Unused' | 'Opened - Usable' | 'Damaged' | 'Defective';
export type ReturnApprovalStatus = 'Pending Approval' | 'Accepted' | 'Rejected';
export type ReorderStatus = 'Normal' | 'Low Stock' | 'Out of Stock';
export type DocumentCategory =
  | 'PURCHASE_ORDER'
  | 'PO_DOCUMENT'
  | 'DELIVERY_NOTE'
  | 'STOCK_ISSUE'
  | 'MTC'
  | 'SUPPLIER_VAT_INVOICE'
  | 'OTHER'
  | 'OTHER_DOCUMENT';

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'STOCK IN'
  | 'STOCK OUT'
  | 'STOCK RETURN'
  | 'DOCUMENT UPLOAD'
  | 'DOCUMENT REPLACE'
  | 'DOCUMENT DOWNLOAD'
  | 'DOCUMENT UPLOAD FAILED'
  | 'DOCUMENT OPTIMIZE'
  | 'REPORT EXPORT'
  | 'USER MANAGEMENT';

export type DocumentCompressionStatus =
  | 'COMPRESSED'
  | 'ALREADY_OPTIMIZED'
  | 'PRESERVED_ORIGINAL'
  | 'SKIPPED_SIGNED'
  | 'SKIPPED_ENCRYPTED'
  | 'FALLBACK_ORIGINAL';

export interface NavFilterState {
  tab?: string;
  poStatus?: POStatus | 'ALL';
  stockStatus?: ReorderStatus | 'ALL';
  expiryFilter?: 'ALL' | 'expired' | 'near' | 'risk';
  department?: string;
  searchQuery?: string;
  reportId?: string;
  reportKey?: string;
  focusSection?: string;
  docCategory?: DocumentCategory | 'ALL';
}

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  isActive: boolean;
  permissions: ModuleKey[];
  modulePermissions?: ModuleCrudMatrix;
  assignedProjects: string[]; // ['ALL'] or array of projectIds
  preferredProjectId?: string;
  mustChangePassword?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserInvite {
  id: string;
  email: string;
  username?: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  permissions: ModuleKey[];
  modulePermissions?: ModuleCrudMatrix;
  assignedProjects: string[];
  invitedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LoginDirectoryEntry {
  id: string;
  uid: string;
  isActive: boolean;
  hasExternalEmail: boolean;
  updatedAt?: Timestamp;
}

export type PasswordResetRequestStatus = 'Pending' | 'Resolved' | 'Dismissed';

export interface PasswordResetRequest {
  id: string;
  loginId: string;
  loginKey: string;
  status: PasswordResetRequestStatus;
  note?: string;
  requestedAt?: Timestamp;
  resolvedAt?: Timestamp;
  resolvedBy?: string;
  resolvedByName?: string;
}

export interface Project {
  id: string;
  projectCode: string;
  projectName: string;
  location: string;
  clientName: string;
  projectManager: string;
  status: ProjectStatus;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupplierRecord {
  id: string;
  supplierCode: string;
  supplierName: string;
  contactPerson: string;
  phone: string;
  email: string;
  status: SupplierStatus;
  address?: string;
  notes?: string;
  createdBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  isVirtual?: boolean;
}

export interface StockItem {
  id: string;
  itemCode: string;
  itemDescription: string;
  department: string;
  manufacturer: string;
  relevantSystem: string;
  uom: string;
  defaultReorderLevel: number;
  projectId?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PurchaseOrderLine {
  id: string;
  serialNo: number;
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
  totalReceivedQty: number;
  remainingPoQty: number;
  totalAmount: number;
  vatRate: number;
  vatAmount: number;
  grandTotalAmount: number;
  poStatus: POStatus;
  lastDnNumber?: string;
  lastReceivedDate?: string;
  expiryDate?: string;
  remarks?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StockReceipt {
  id: string;
  serialNo: number;
  txRef: string;
  poLineId: string;
  balanceId: string;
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
  dnNumber: string;
  receivedDate: string;
  supplierName: string;
  uom: string;
  unitPrice: number;
  poOrderQty: number;
  stockInQty: number;
  remainingPoQtyAfter: number;
  totalAmount: number;
  vatRate: number;
  vatAmount: number;
  grandTotalAmount: number;
  poStatusAfter: POStatus;
  expiryDate?: string;
  remarks?: string;
  receivedBy: string;
  receivedByName: string;
  createdAt?: Timestamp;
}

export interface StockIssue {
  id: string;
  serialNo: number;
  txRef: string;
  balanceId: string;
  projectId: string;
  projectCode: string;
  issueDate: string;
  sirNo: string;
  itemCode: string;
  itemDescription: string;
  department: string;
  manufacturer: string;
  poNumber: string;
  supplierName: string;
  uom: string;
  unitPrice: number;
  stockOutQty: number;
  totalAmount: number;
  issuedToLocation: string;
  requestedBy: string;
  returnedQty: number;
  stockReturnNote?: string;
  issuedBy: string;
  issuedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StockReturn {
  id: string;
  serialNo: number;
  txRef: string;
  issueId: string;
  balanceId: string;
  projectId: string;
  projectCode: string;
  originalSirNo: string;
  itemCode: string;
  itemDescription: string;
  poNumber: string;
  uom: string;
  unitPrice: number;
  returnQty: number;
  returnValue: number;
  returnDate: string;
  returnCondition: ReturnCondition;
  receivedBy: string;
  approvedBy?: string;
  approvalStatus: ReturnApprovalStatus;
  reason?: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface InventoryBalance {
  id: string;
  projectId: string;
  projectCode: string;
  itemCode: string;
  itemDescription: string;
  department: string;
  manufacturer: string;
  supplierName: string;
  poNumber: string;
  uom: string;
  unitPrice: number;
  stockInTotalQty: number;
  grossStockOutQty: number;
  acceptedReturnQty: number;
  netStockOutQty: number;
  balanceQty: number;
  inventoryValue: number;
  expiryDate?: string;
  updatedAt?: Timestamp;
}

export interface ReorderSetting {
  id: string;
  projectId: string;
  projectCode: string;
  itemCode: string;
  itemDescription: string;
  reorderLevel: number;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  username?: string;
  userRole?: UserRole;
  action: AuditAction;
  moduleName: string;
  recordId: string;
  txRef: string;
  previousValues: string;
  updatedValues: string;
  documentRef?: string;
  reason: string;
  projectId?: string;
  projectCode?: string;
  timestamp?: Timestamp;
}

export interface SystemSettings {
  id: string;
  companyName: string;
  companyAddress?: string;
  currencySymbol: string;
  defaultVatPercent: number;
  expiryWarningDays: number;
  departments: string[];
  uoms: string[];
  manufacturers: string[];
  suppliers: string[];
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface ProjectSetting {
  id: string;
  projectId: string;
  projectCode: string;
  defaultVatPercent: number;
  expiryWarningDays: number;
  lowStockAlertsEnabled: boolean;
  poNumberPrefix?: string;
  dnNumberPrefix?: string;
  sirNumberPrefix?: string;
  warehouseLocation?: string;
  projectNotes?: string;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export type ErpThemeId =
  | 'aurora_rainbow'
  | 'ocean_fusion'
  | 'neon_spectrum'
  | 'sunset_carnival'
  | 'emerald_executive'
  | 'royal_sapphire'
  | 'midnight_carbon'
  | 'crimson_terracotta';

export interface ThemeCustomColors {
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  sidebarBg?: string;
  canvasBg?: string;
  cardBg?: string;
  chartInColor?: string;
  chartOutColor?: string;
}

export interface AppearanceSettings {
  id: string;
  themeId: ErpThemeId;
  customColors?: Partial<Record<ErpThemeId, ThemeCustomColors>>;
  updatedBy: string;
  updatedByName: string;
  updatedAt?: Timestamp;
}

export type ErpDateFormat =
  | 'DD-MMM-YYYY'
  | 'DD-MM-YYYY'
  | 'DD/MMM/YYYY'
  | 'DD/MM/YYYY'
  | 'MM-DD-YYYY'
  | 'YYYY-MM-DD';

export interface DateFormatSettings {
  id: string;
  dateFormat: ErpDateFormat;
  updatedBy: string;
  updatedByName: string;
  updatedAt?: Timestamp;
}

export interface PoSerialLease {
  serialNo: number;
  uid: string;
  expiresAtMs: number;
}

export interface PoSerialReservation {
  serialNo: number;
  leaseId: string;
}

export const COMPANY_LOGO_URL = '/assets/aistudio/Option_4___Layers_871284b3.png';
export const COMPANY_FULL_TITLE = 'MEP Specialized Systems';

export interface ErpDocument {
  id: string;
  documentId?: string;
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
  originalFileName: string;
  storedFileName?: string;
  storageFileId?: string;
  storagePath: string;
  downloadUrl: string;
  fileType: string;
  originalFileType?: string;
  fileSize: number;
  originalFileSize?: number;
  compressedFileSize?: number;
  spaceSavedBytes?: number;
  compressionStatus?: DocumentCompressionStatus;
  compressionPercent?: number;
  compressionMethod?: string;
  originalSha256?: string;
  optimizedSha256?: string;
  isOptimized?: boolean;
  previousDocId?: string;
  deduplicatedFromDocId?: string;
  storageMode?: 'STORAGE' | 'FIRESTORE';
  chunkCount?: number;
  version: number;
  isCurrent: boolean;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt?: Timestamp;
  notes?: string;
}

export const ALL_MODULES: { key: ModuleKey; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'stockUpdate', label: 'Stock Update' },
  { key: 'stockOut', label: 'Stock Out' },
  { key: 'inventoryList', label: 'Inventory List' },
  { key: 'suppliers', label: 'Suppliers & Vendors' },
  { key: 'globalSearch', label: 'Advanced Search' },
  { key: 'documents', label: 'Document Center' },
  { key: 'reports', label: 'Reports' },
  { key: 'auditLog', label: 'Audit Log' },
  { key: 'userManagement', label: 'User Management' },
  { key: 'settings', label: 'Settings' },
];

export const GRANULAR_MODULES: { key: GranularModuleKey; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'projects', label: 'Projects' },
  { key: 'purchaseOrders', label: 'Purchase Orders' },
  { key: 'stockUpdate', label: 'Stock Update & Receipts' },
  { key: 'stockOut', label: 'Stock Out & Returns' },
  { key: 'inventoryList', label: 'Inventory List' },
  { key: 'suppliers', label: 'Suppliers & Vendors' },
  { key: 'documents', label: 'Document Center' },
  { key: 'reports', label: 'Reports' },
  { key: 'auditLog', label: 'Audit Log' },
  { key: 'userManagement', label: 'User Management' },
  { key: 'settings', label: 'Settings' },
];

export const ROLE_DEFAULT_PERMISSIONS: Record<UserRole, ModuleKey[]> = {
  SUPER_ADMIN: ['dashboard', 'stockUpdate', 'stockOut', 'inventoryList', 'suppliers', 'globalSearch', 'documents', 'reports', 'auditLog', 'userManagement', 'settings'],
  ADMIN: ['dashboard', 'stockUpdate', 'stockOut', 'inventoryList', 'suppliers', 'globalSearch', 'documents', 'reports', 'auditLog', 'userManagement', 'settings'],
  STORE_MANAGER: ['dashboard', 'stockUpdate', 'stockOut', 'inventoryList', 'suppliers', 'globalSearch', 'documents', 'reports'],
  VIEWER: ['dashboard', 'inventoryList', 'suppliers', 'globalSearch', 'documents', 'reports'],
};

export function buildDefaultModulePermissions(role: UserRole, enabledModules?: ModuleKey[]): ModuleCrudMatrix {
  const mods = enabledModules || ROLE_DEFAULT_PERMISSIONS[role];
  const isFullAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
  const isStoreMgr = role === 'STORE_MANAGER';
  const matrix: ModuleCrudMatrix = {};

  for (const m of GRANULAR_MODULES) {
    const baseMod: ModuleKey =
      m.key === 'projects' ? 'settings' : m.key === 'purchaseOrders' ? 'stockUpdate' : m.key;
    const hasView = isFullAdmin
      ? true
      : m.key === 'suppliers'
      ? mods.includes('suppliers') || mods.includes('dashboard') || mods.includes('settings')
      : mods.includes(baseMod);

    if (isFullAdmin) {
      matrix[m.key] = {
        view: hasView,
        add: hasView,
        edit: hasView,
        delete: role === 'SUPER_ADMIN' ? hasView : hasView && m.key !== 'userManagement',
        manage: hasView,
      };
    } else if (isStoreMgr) {
      const canAddOp =
        hasView && (m.key === 'stockUpdate' || m.key === 'stockOut' || m.key === 'documents' || m.key === 'purchaseOrders');
      matrix[m.key] = {
        view: hasView,
        add: canAddOp,
        edit: false,
        delete: false,
        manage: false,
      };
    } else {
      matrix[m.key] = {
        view: hasView,
        add: false,
        edit: false,
        delete: false,
        manage: false,
      };
    }
  }
  return matrix;
}
