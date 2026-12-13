import React, { useEffect, useMemo, useState } from 'react';
import { Search, ShieldCheck, Eye, FileSpreadsheet } from 'lucide-react';
import { useErpData } from '../context/ErpDataContext';
import { useAuth } from '../context/AuthContext';
import { useDateFormat } from '../context/DateFormatContext';
import { AuditAction, AuditLog, NavFilterState } from '../types/erp';
import { Pagination } from '../components/ui/Pagination';
import { Modal } from '../components/ui/Modal';
import { exportToExcel } from '../utils/excelExport';
import { formatDateDMY, formatDateTimeDMY, getTodayISO, sanitizeDateForFilename } from '../utils/formatters';
import { clampPageNumber, getSequentialSerialNumber } from '../utils/sequentialNumbering';

interface AuditLogPageProps {
  initialFilter?: NavFilterState;
  filterKey?: number;
}

export const AuditLogPage: React.FC<AuditLogPageProps> = ({ initialFilter, filterKey }) => {
  const { profile } = useAuth();
  const { scopedAuditLogs, selectedProjectId, accessibleProjects, effectiveSettings } = useErpData();
  useDateFormat();

  const [searchQuery, setSearchQuery] = useState(initialFilter?.searchQuery || '');
  const [actionFilter, setActionFilter] = useState<'ALL' | AuditAction>('ALL');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [inspectLog, setInspectLog] = useState<AuditLog | null>(null);

  useEffect(() => {
    if (initialFilter?.searchQuery !== undefined) {
      setSearchQuery(initialFilter.searchQuery);
      setPage(1);
    }
  }, [filterKey, initialFilter]);

  useEffect(() => {
    setPage(1);
    setInspectLog(null);
  }, [selectedProjectId]);

  const projectCodeById = useMemo(
    () => new Map(accessibleProjects.map((p) => [p.id, p.projectCode])),
    [accessibleProjects]
  );

  const resolveLogProjectLabel = (log: AuditLog) => {
    if (log.projectId && projectCodeById.has(log.projectId)) {
      return projectCodeById.get(log.projectId)!;
    }
    return log.projectCode || (log.projectId ? log.projectId : '—');
  };

  const modules = useMemo(() => {
    const s = new Set(scopedAuditLogs.map((l) => l.moduleName));
    return Array.from(s).sort();
  }, [scopedAuditLogs]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedAuditLogs.filter((l) => {
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;
      if (moduleFilter !== 'ALL' && l.moduleName !== moduleFilter) return false;
      if (!q) return true;
      const projLabel = resolveLogProjectLabel(l).toLowerCase();
      return (
        l.userName.toLowerCase().includes(q) ||
        (l.username || '').toLowerCase().includes(q) ||
        (l.userRole || '').toLowerCase().includes(q) ||
        projLabel.includes(q) ||
        (l.documentRef || '').toLowerCase().includes(q) ||
        l.userId.toLowerCase().includes(q) ||
        l.txRef.toLowerCase().includes(q) ||
        l.recordId.toLowerCase().includes(q) ||
        l.reason.toLowerCase().includes(q) ||
        l.updatedValues.toLowerCase().includes(q)
      );
    });
  }, [scopedAuditLogs, actionFilter, moduleFilter, searchQuery, projectCodeById]);

  const safePage = useMemo(
    () => clampPageNumber(page, filtered.length, pageSize),
    [page, filtered.length, pageSize]
  );

  const paged = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  const formatTs = (log: AuditLog) => {
    if (!log.timestamp) return 'Pending...';
    return formatDateTimeDMY(log.timestamp, '—');
  };

  const selectedProjectLabel =
    selectedProjectId === 'ALL'
      ? 'All System Modules'
      : accessibleProjects.find((p) => p.id === selectedProjectId)?.projectCode || selectedProjectId;

  const handleExportAudit = () => {
    exportToExcel(
      `MEP_Specialized_Systems_Audit_Log_${sanitizeDateForFilename(formatDateDMY(getTodayISO()))}.xlsx`,
      [
        'Serial No.',
        'Date & Time',
        'Project Code',
        'User Name',
        'Username',
        'User Role',
        'User UID',
        'Action',
        'Module',
        'Record ID',
        'Document Reference',
        'Tx Ref',
        'Previous Values',
        'Updated Values',
        'Reason',
      ],
      filtered.map((l, idx) => [
        getSequentialSerialNumber(idx),
        formatTs(l),
        resolveLogProjectLabel(l),
        l.userName,
        l.username || '—',
        l.userRole || '—',
        l.userId,
        l.action,
        l.moduleName,
        l.recordId,
        l.documentRef || '—',
        l.txRef,
        l.previousValues,
        l.updatedValues,
        l.reason,
      ]),
      {
        companyName: effectiveSettings.companyName,
        reportTitle: 'Immutable ERP Audit Trail',
        projectLabel: selectedProjectLabel,
        filtersSummary: `Action=${actionFilter} | Module=${moduleFilter}`,
        generatedBy: profile?.displayName || 'System',
        generatedAt: formatDateTimeDMY(new Date()),
      }
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs text-slate-700">
          <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
          <span>
            <strong>Immutable Audit Trail</strong> ({selectedProjectLabel}) · Protected by Firestore security rules against update or deletion.
          </span>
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
              placeholder="Search user, ref, record ID..."
              className="pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <select
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value as 'ALL' | AuditAction);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter by action"
          >
            <option value="ALL">All Actions</option>
            <option value="CREATE">CREATE</option>
            <option value="UPDATE">UPDATE</option>
            <option value="DELETE">DELETE</option>
            <option value="STOCK IN">STOCK IN</option>
            <option value="STOCK OUT">STOCK OUT</option>
            <option value="STOCK RETURN">STOCK RETURN</option>
            <option value="DOCUMENT UPLOAD">DOCUMENT UPLOAD</option>
            <option value="DOCUMENT REPLACE">DOCUMENT REPLACE</option>
            <option value="DOCUMENT DOWNLOAD">DOCUMENT DOWNLOAD</option>
            <option value="REPORT EXPORT">REPORT EXPORT</option>
            <option value="USER MANAGEMENT">USER MANAGEMENT</option>
          </select>

          <select
            value={moduleFilter}
            onChange={(e) => {
              setModuleFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter by module"
          >
            <option value="ALL">All Modules</option>
            {modules.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleExportAudit}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="erp-table-scroll erp-scroll">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
              <tr>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Date &amp; Time</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Project</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">User Name</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Role / UID</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Action Performed</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Module Name</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Tx Reference</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Record / Doc Ref</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Reason</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">Payload Diff</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-slate-500">
                    No audit records found for the selected project scope.
                  </td>
                </tr>
              ) : (
                paged.map((log, idx) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {getSequentialSerialNumber(idx, safePage, pageSize)}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatTs(log)}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {resolveLogProjectLabel(log)}
                    </td>
                    <td className="px-3.5 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      {log.userName}
                      {log.username && (
                        <span className="text-[11px] font-mono text-slate-500 ml-1">(@{log.username})</span>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                      {log.userRole ? `${log.userRole} · ` : ''}{log.userId.slice(0, 8)}…
                    </td>
                    <td className="px-3.5 py-2.5 font-semibold text-teal-800 whitespace-nowrap">{log.action}</td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">{log.moduleName}</td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-800 whitespace-nowrap">{log.txRef}</td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-600 max-w-[200px] truncate" title={log.documentRef || log.recordId}>
                      {log.documentRef || log.recordId}
                    </td>
                    <td className="px-3.5 py-2.5 max-w-[240px] truncate text-slate-700" title={log.reason}>
                      {log.reason}
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setInspectLog(log)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          currentPage={safePage}
          totalItems={filtered.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
        />
      </div>

      <Modal
        open={Boolean(inspectLog)}
        onClose={() => setInspectLog(null)}
        title="Audit Event Payload Diff"
        subtitle={inspectLog ? `${inspectLog.action} · ${inspectLog.moduleName} · ${inspectLog.txRef}` : ''}
        maxWidthClass="max-w-2xl"
      >
        {inspectLog && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div>
                <span className="text-slate-500 block">Actor</span>
                <span className="font-semibold">
                  {inspectLog.userName}
                  {inspectLog.username ? ` (@${inspectLog.username})` : ''}
                  {inspectLog.userRole ? ` · ${inspectLog.userRole}` : ''}
                </span>
                <span className="text-[11px] font-mono text-slate-500 block">UID: {inspectLog.userId}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Timestamp</span>
                <span className="font-mono">{formatTs(inspectLog)}</span>
                {inspectLog.documentRef && (
                  <span className="text-[11px] font-mono text-teal-800 block mt-0.5">
                    Doc: {inspectLog.documentRef}
                  </span>
                )}
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 block">Reason for Modification</span>
                <span className="text-slate-900">{inspectLog.reason}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <p className="font-semibold text-slate-700 mb-1">Previous Values</p>
                <pre className="p-3 bg-slate-900 text-slate-200 rounded-lg font-mono text-[11px] overflow-x-auto max-h-60">
                  {inspectLog.previousValues || '{}'}
                </pre>
              </div>
              <div>
                <p className="font-semibold text-slate-700 mb-1">Updated Values</p>
                <pre className="p-3 bg-slate-900 text-teal-300 rounded-lg font-mono text-[11px] overflow-x-auto max-h-60">
                  {inspectLog.updatedValues || '{}'}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
