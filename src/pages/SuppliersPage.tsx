import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { ModuleKey, NavFilterState, SupplierRecord, SupplierStatus } from '../types/erp';
import { formatCurrency, round2 } from '../utils/formatters';
import { clampPageNumber, getSequentialSerialNumber } from '../utils/sequentialNumbering';
import {
  deleteSupplier,
  generateNextSupplierCode,
  updateSupplierStatus,
  upsertSupplier,
} from '../services/erpService';
import { useToast } from '../components/ui/Toast';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Pagination } from '../components/ui/Pagination';

interface SuppliersPageProps {
  onNavigate?: (module: ModuleKey, filter?: NavFilterState) => void;
}

export const SuppliersPage: React.FC<SuppliersPageProps> = ({ onNavigate }) => {
  const { profile, actorInfo, isAdmin } = useAuth();
  const { suppliers, purchaseOrders, effectiveSettings } = useErpData();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SupplierStatus>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [submitting, setSubmitting] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SupplierRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SupplierRecord | null>(null);
  const [form, setForm] = useState({
    supplierCode: '',
    supplierName: '',
    contactPerson: '',
    phone: '',
    email: '',
    status: 'Active' as SupplierStatus,
    address: '',
    notes: '',
  });

  // Live PO count & total PO value per supplier (strictly from active scoped purchaseOrders)
  const supplierPoStats = useMemo(() => {
    const map = new Map<string, { poNumbers: Set<string>; lineCount: number; totalExclVat: number; totalInclVat: number }>();
    for (const po of purchaseOrders) {
      const key = (po.supplierName || '').trim().toLowerCase();
      if (!key) continue;
      let stats = map.get(key);
      if (!stats) {
        stats = { poNumbers: new Set<string>(), lineCount: 0, totalExclVat: 0, totalInclVat: 0 };
        map.set(key, stats);
      }
      if (po.poNumber) stats.poNumbers.add(po.poNumber.trim().toUpperCase());
      stats.lineCount += 1;
      stats.totalExclVat = round2(stats.totalExclVat + po.totalAmount);
      stats.totalInclVat = round2(stats.totalInclVat + po.grandTotalAmount);
    }
    return map;
  }, [purchaseOrders]);

  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.supplierName.toLowerCase().includes(q) ||
        s.supplierCode.toLowerCase().includes(q) ||
        (s.contactPerson || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q)
      );
    });
  }, [suppliers, searchQuery, statusFilter]);

  const safePage = useMemo(
    () => clampPageNumber(page, filteredSuppliers.length, pageSize),
    [page, filteredSuppliers.length, pageSize]
  );

  const pagedSuppliers = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredSuppliers.slice(start, start + pageSize);
  }, [filteredSuppliers, safePage, pageSize]);

  const activeCount = useMemo(
    () => suppliers.filter((s) => s.status === 'Active').length,
    [suppliers]
  );
  const inactiveCount = useMemo(
    () => suppliers.filter((s) => s.status === 'Inactive').length,
    [suppliers]
  );
  const totalScopedPoValueInclVat = useMemo(
    () => round2(purchaseOrders.reduce((sum, po) => sum + po.grandTotalAmount, 0)),
    [purchaseOrders]
  );

  const openAddModal = async () => {
    const nextCode = await generateNextSupplierCode(suppliers);
    setEditTarget(null);
    setForm({
      supplierCode: nextCode,
      supplierName: '',
      contactPerson: '',
      phone: '',
      email: '',
      status: 'Active',
      address: '',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (sup: SupplierRecord) => {
    setEditTarget(sup);
    setForm({
      supplierCode: sup.supplierCode,
      supplierName: sup.supplierName,
      contactPerson: sup.contactPerson || '',
      phone: sup.phone || '',
      email: sup.email || '',
      status: sup.status,
      address: sup.address || '',
      notes: sup.notes || '',
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !isAdmin) return;
    setSubmitting(true);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      await upsertSupplier(actor, form, editTarget, suppliers);
      showToast(
        'success',
        editTarget ? 'Supplier Updated' : 'Supplier Registered',
        `${form.supplierName} (${form.supplierCode}) saved.`
      );
      setModalOpen(false);
    } catch (err) {
      showToast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save supplier');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (sup: SupplierRecord) => {
    if (!profile || !isAdmin) return;
    const nextStatus: SupplierStatus = sup.status === 'Active' ? 'Inactive' : 'Active';
    setSubmitting(true);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      await updateSupplierStatus(actor, sup, nextStatus);
      showToast('success', 'Status Updated', `${sup.supplierName} marked as ${nextStatus}.`);
    } catch (err) {
      showToast('error', 'Status Update Failed', err instanceof Error ? err.message : 'Unable to update status');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !profile || !isAdmin) return;
    setSubmitting(true);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      await deleteSupplier(actor, deleteTarget);
      showToast('success', 'Supplier Deleted', `${deleteTarget.supplierName} removed from directory.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete supplier');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Total Registered Vendors</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{suppliers.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Active Suppliers</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">{activeCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Inactive Suppliers</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-600 mt-1">{inactiveCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Total PO Spend (Incl. VAT)</p>
          <p className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(totalScopedPoValueInclVat, effectiveSettings.currencySymbol)}
          </p>
        </div>
      </div>

      {/* Filter & Actions Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-teal-700" />
            Suppliers &amp; Vendors Directory ({filteredSuppliers.length})
          </h2>
          <p className="text-xs text-slate-500">
            Live database directory synced with Procurement, Stock Update POs, and System Settings.
          </p>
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
              placeholder="Search name, code, contact, phone..."
              className="pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg w-60 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | SupplierStatus);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            aria-label="Filter by Supplier Status"
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
          {isAdmin && (
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Supplier
            </button>
          )}
        </div>
      </div>

      {/* Directory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="erp-table-scroll erp-scroll">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
              <tr>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Supplier Code / ID</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Supplier Name</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Contact Person</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Phone</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Email</th>
                <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">POs / Lines</th>
                <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">PO Value (Incl. VAT)</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Status</th>
                <th className="px-3 py-3 font-semibold text-right whitespace-nowrap sticky right-0 z-30 bg-slate-900">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pagedSuppliers.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center text-slate-500">
                    No suppliers match your search or status filter.
                  </td>
                </tr>
              ) : (
                pagedSuppliers.map((sup, idx) => {
                  const stats = supplierPoStats.get(sup.supplierName.trim().toLowerCase());
                  const uniquePoCount = stats ? stats.poNumbers.size : 0;
                  const lineCount = stats ? stats.lineCount : 0;
                  const totalInclVat = stats ? stats.totalInclVat : 0;

                  return (
                    <tr key={sup.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-semibold tabular-nums text-slate-700">
                        {getSequentialSerialNumber(idx, safePage, pageSize)}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">
                        {sup.supplierCode}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900 min-w-[200px]">
                        <div>{sup.supplierName}</div>
                        {sup.address && (
                          <div className="text-[11px] font-normal text-slate-500 truncate max-w-[240px]">
                            {sup.address}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {sup.contactPerson ? (
                          <span className="inline-flex items-center gap-1">
                            <UserCheck className="w-3 h-3 text-slate-400" />
                            {sup.contactPerson}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {sup.phone ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-slate-400" />
                            {sup.phone}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {sup.email ? (
                          <span className="inline-flex items-center gap-1">
                            <Mail className="w-3 h-3 text-slate-400" />
                            {sup.email}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {lineCount > 0 && onNavigate ? (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate('stockUpdate', {
                                tab: 'register',
                                searchQuery: sup.supplierName,
                              })
                            }
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold cursor-pointer"
                            title="View Purchase Orders from this supplier"
                          >
                            {uniquePoCount} POs ({lineCount})
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        ) : (
                          <span className="text-slate-500">
                            {uniquePoCount} POs ({lineCount})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(totalInclVat, effectiveSettings.currencySymbol)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            sup.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {sup.status === 'Active' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          {sup.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap sticky right-0 z-10 bg-white border-l border-slate-100">
                        <div className="inline-flex items-center gap-1.5">
                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate('stockUpdate', {
                                  tab: 'register',
                                  searchQuery: sup.supplierName,
                                })
                              }
                              className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
                              title="Open Supplier POs"
                            >
                              POs
                            </button>
                          )}
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(sup)}
                                className="p-1.5 text-slate-500 hover:text-teal-700 rounded hover:bg-slate-100 cursor-pointer"
                                title="Edit Supplier Details"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleToggleStatus(sup)}
                                className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer disabled:opacity-50 ${
                                  sup.status === 'Active'
                                    ? 'text-amber-800 bg-amber-50 border-amber-200 hover:bg-amber-100'
                                    : 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                                }`}
                              >
                                {sup.status === 'Active' ? 'Deactivate' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => setDeleteTarget(sup)}
                                className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                                title="Delete Unused Supplier"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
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
          totalItems={filteredSuppliers.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
        />
      </div>

      {/* Add / Edit Supplier Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editTarget ? `Edit Supplier — ${editTarget.supplierName}` : 'Register New Supplier / Vendor'}
        subtitle="Manage vendor contact details and active status for Purchase Orders"
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Supplier Code / ID *</label>
              <input
                type="text"
                required
                value={form.supplierCode}
                onChange={(e) => setForm({ ...form, supplierCode: e.target.value })}
                placeholder="SUP-001"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono uppercase"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Supplier Name *</label>
              <input
                type="text"
                required
                value={form.supplierName}
                onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                placeholder="e.g. Gulf MEP Supplies Co."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Contact Person</label>
              <input
                type="text"
                value={form.contactPerson}
                onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                placeholder="Primary account contact"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Status *</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as SupplierStatus })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+966 5x xxx xxxx"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="sales@supplier.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Address / Warehouse Location</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="City, district, or street address"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Payment terms, lead time, or material specialties..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : editTarget ? 'Save Supplier Changes' : 'Register Supplier'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Supplier Record"
        message={`Delete supplier "${deleteTarget?.supplierName}" (${deleteTarget?.supplierCode})? Suppliers referenced by existing Purchase Orders, Receipts, or Stock Balances cannot be deleted and must be set to Inactive instead.`}
        confirmLabel="Delete Supplier"
        danger
        loading={submitting}
      />
    </div>
  );
};
