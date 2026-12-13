import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Layers, Loader2, Printer, X } from 'lucide-react';
import {
  applicationLogo,
  COMPANY_NAME,
  COMPANY_SUBTITLE,
  resolveCompanyName,
} from '../../config/branding';
import { StockReceipt, SystemSettings } from '../../types/erp';
import { useDateFormat } from '../../context/DateFormatContext';
import {
  cleanItemDescription,
  formatCurrency,
  formatDateDMY,
  formatQty,
  getTodayISO,
  round2,
  sanitizeDateForFilename,
} from '../../utils/formatters';
import {
  ItemsPerPageSetting,
  paginateConsolidatedItems,
} from '../../utils/grnGrouping';
import { generateConsolidatedGrnPdf } from '../../utils/consolidatedGrnPdf';
import { useToast } from './Toast';

interface ConsolidatedGrnPrintModalProps {
  open: boolean;
  onClose: () => void;
  poNumber: string;
  dnNumber: string;
  receivedDate: string;
  projectCode: string;
  receipts: StockReceipt[];
  settings: SystemSettings;
}

export const ConsolidatedGrnPrintModal: React.FC<ConsolidatedGrnPrintModalProps> = ({
  open,
  onClose,
  poNumber,
  dnNumber,
  receivedDate,
  projectCode,
  receipts,
  settings,
}) => {
  const logoRef = useRef<HTMLImageElement | null>(null);
  const { showToast } = useToast();
  useDateFormat();

  const [itemsPerPage, setItemsPerPage] = useState<ItemsPerPageSetting>('ALL');
  const [exportingPdf, setExportingPdf] = useState(false);

  // Scoped strictly to this print preview session; defaults to single consolidated A4 page view
  useEffect(() => {
    if (!open) return;
    setItemsPerPage('ALL');
    setExportingPdf(false);
  }, [open, poNumber, dnNumber, receivedDate, receipts.length]);

  const sortedReceipts = useMemo(
    () => [...receipts].sort((a, b) => Number(a.serialNo) - Number(b.serialNo)),
    [receipts]
  );

  const pages = useMemo(
    () => paginateConsolidatedItems(sortedReceipts, itemsPerPage),
    [sortedReceipts, itemsPerPage]
  );

  const isVisible = open && sortedReceipts.length > 0;

  useEffect(() => {
    if (!isVisible) return;
    document.body.classList.add('printing-voucher');
    return () => {
      document.body.classList.remove('printing-voucher');
    };
  }, [isVisible]);

  if (!isVisible) return null;

  const itemsPerPageOptions: { value: ItemsPerPageSetting; label: string }[] = [
    {
      value: 'ALL',
      label:
        sortedReceipts.length <= 22
          ? `All Items on 1 Page (${sortedReceipts.length})`
          : `All Items (${sortedReceipts.length} · Auto A4)`,
    },
    { value: 2, label: '2 items per page' },
    { value: 3, label: '3 items per page' },
    { value: 5, label: '5 items per page' },
    { value: 10, label: '10 items per page' },
    { value: 15, label: '15 items per page' },
    { value: 20, label: '20 items per page' },
    { value: 25, label: '25 items per page' },
  ];

  // Consolidated document-level values shown ONCE (never repeated per GRN)
  const uniquePoDates = Array.from(
    new Set(sortedReceipts.map((r) => formatDateDMY(r.poDate)).filter(Boolean))
  );
  const uniqueMsrNos = Array.from(
    new Set(sortedReceipts.map((r) => (r.msrNo || '').trim()).filter(Boolean))
  );
  const uniqueSuppliers = Array.from(
    new Set(sortedReceipts.map((r) => (r.supplierName || '').trim()).filter(Boolean))
  );
  const uniqueDepts = Array.from(
    new Set(sortedReceipts.map((r) => (r.department || '').trim()).filter(Boolean))
  );
  const uniqueSystems = Array.from(
    new Set(sortedReceipts.map((r) => (r.relevantSystem || '').trim()).filter(Boolean))
  );
  const uniqueStatuses = Array.from(
    new Set(sortedReceipts.map((r) => r.poStatusAfter).filter(Boolean))
  );
  const uniqueRemarks = Array.from(
    new Set(sortedReceipts.map((r) => (r.remarks || '').trim()).filter(Boolean))
  );
  const uniqueReceivers = Array.from(
    new Set(sortedReceipts.map((r) => (r.receivedByName || '').trim()).filter(Boolean))
  );
  const consolidatedGrnRefs = sortedReceipts.map((r) => r.txRef).filter(Boolean);

  const totalStockInQty = round2(
    sortedReceipts.reduce((sum, r) => sum + (Number(r.stockInQty) || 0), 0)
  );
  const totalBatchValue = round2(
    sortedReceipts.reduce(
      (sum, r) => sum + (Number(r.stockInQty) || 0) * (Number(r.unitPrice) || 0),
      0
    )
  );
  const totalGrandPoValue = round2(
    sortedReceipts.reduce((sum, r) => sum + (Number(r.grandTotalAmount) || 0), 0)
  );
  const uniqueVatRates = Array.from(
    new Set(sortedReceipts.map((r) => Number(r.vatRate) || 0))
  );

  const handlePrint = () => {
    const prevTitle = document.title;
    const safePo = (poNumber || 'PO').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const safeDn = (dnNumber || 'DN').replace(/[^a-zA-Z0-9_-]+/g, '_');
    document.title = `MEP_Specialized_Systems_${safePo}_${safeDn}_Consolidated_GRN`;
    const restoreTitle = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', restoreTitle);
    };
    window.addEventListener('afterprint', restoreTitle);

    const img = logoRef.current;
    if (img && !img.complete) {
      img.onload = () => {
        window.print();
        setTimeout(() => {
          document.title = prevTitle;
        }, 1200);
      };
      return;
    }
    window.print();
    setTimeout(() => {
      document.title = prevTitle;
    }, 1200);
  };

  const handleSavePdf = async () => {
    setExportingPdf(true);
    try {
      const pdfBytes = await generateConsolidatedGrnPdf({
        pages,
        allReceipts: sortedReceipts,
        poNumber,
        dnNumber,
        receivedDate,
        projectCode,
        settings,
      });
      const blob = new Blob([pdfBytes.buffer as ArrayBuffer], {
        type: 'application/pdf',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const safePo = (poNumber || 'PO').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const safeDn = (dnNumber || 'DN').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const dateSuffix = sanitizeDateForFilename(formatDateDMY(receivedDate || getTodayISO()));
      link.href = url;
      link.setAttribute(
        'download',
        `MEP_Specialized_Systems_${safePo}_${safeDn}_${dateSuffix}_Consolidated_GRN.pdf`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast(
        'success',
        'PDF Generated',
        `Downloaded consolidated GRN PDF for PO ${poNumber} / DN ${dnNumber} (${pages.length} page${pages.length === 1 ? '' : 's'}).`
      );
    } catch (err) {
      showToast(
        'error',
        'PDF Export Failed',
        err instanceof Error ? err.message : 'Unable to generate PDF document'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const companyDisplay = resolveCompanyName(settings.companyName);

  const content = (
    <div className="voucher-print-portal fixed inset-0 z-50 bg-slate-950/70 flex flex-col overflow-hidden print:static print:inset-auto print:bg-white print:p-0 print:block print:overflow-visible">
      {/* Top Action & Configuration Bar (Screen Only) */}
      <div className="bg-white border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0 shadow-sm no-print">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Consolidated GRN — PO {poNumber} · DN {dnNumber}
              </h3>
              <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-teal-50 text-teal-800 border border-teal-200">
                {formatDateDMY(receivedDate)}
              </span>
              <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-slate-100 text-slate-800 border border-slate-200">
                {sortedReceipts.length} Item{sortedReceipts.length === 1 ? '' : 's'} ·{' '}
                {pages.length} Page{pages.length === 1 ? '' : 's'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Single consolidated GRN document with continuous item numbering and one final signature section.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
            <label
              htmlFor="items-per-page-select"
              className="text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              Items Per Page
            </label>
            <select
              id="items-per-page-select"
              value={String(itemsPerPage)}
              onChange={(e) => {
                const raw = e.target.value;
                setItemsPerPage(
                  raw === 'ALL' ? 'ALL' : (Number(raw) as ItemsPerPageSetting)
                );
              }}
              className="px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 cursor-pointer"
            >
              {itemsPerPageOptions.map((opt) => (
                <option key={String(opt.value)} value={String(opt.value)}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleSavePdf()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            {exportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {exportingPdf ? 'Generating PDF...' : 'Save as PDF'}
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
            aria-label="Close consolidated GRN print preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* A4 Paginated Consolidated GRN Workspace */}
      <div className="consolidated-grn-print-root flex-1 overflow-y-auto p-6 space-y-6 print:p-0 print:space-y-0 print:overflow-visible">
        {pages.map((pageReceipts, pageIdx) => {
          const isFirstPage = pageIdx === 0;
          const isLastPage = pageIdx === pages.length - 1;
          const startItemNo =
            pages.slice(0, pageIdx).reduce((acc, p) => acc + p.length, 0) + 1;
          const endItemNo = startItemNo + pageReceipts.length - 1;
          const isDense = pageReceipts.length > 14;
          const strictSinglePage = pageReceipts.length <= 25;

          return (
            <div key={`consolidated-page-${pageIdx}`} className="consolidated-grn-page-wrap space-y-2 print:space-y-0">
              <div className="max-w-[210mm] mx-auto flex items-center justify-between text-[11px] font-medium text-slate-300 px-1 no-print">
                <span>
                  Page {pageIdx + 1} of {pages.length} · Items #{startItemNo}–#{endItemNo} of{' '}
                  {sortedReceipts.length}
                </span>
                <span className="font-mono">
                  PO {poNumber} · DN {dnNumber} · {formatDateDMY(receivedDate)}
                </span>
              </div>

              <section
                className={`consolidated-grn-page ${
                  isLastPage ? 'consolidated-grn-page--last' : ''
                } w-full max-w-[210mm] mx-auto bg-white text-slate-900 rounded-xl shadow-2xl border border-slate-200 p-[8mm] flex flex-col justify-between print:shadow-none print:border-0 print:rounded-none`}
                style={strictSinglePage ? { minHeight: '279mm' } : undefined}
              >
                <div className="space-y-4">
                  {/* Top Company Header (Full on Page 1, Compact Continuation on Page 2+) */}
                  <div
                    className={`flex items-center justify-between gap-4 border-b-2 border-slate-900 ${
                      isFirstPage ? 'pb-3' : 'pb-2'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <img
                        ref={pageIdx === 0 ? logoRef : undefined}
                        src={applicationLogo}
                        alt={COMPANY_NAME}
                        className={`${
                          isFirstPage ? 'h-12' : 'h-9'
                        } w-auto max-w-[165px] object-contain shrink-0`}
                      />
                      <div className="min-w-0">
                        <h1
                          className={`${
                            isFirstPage ? 'text-base' : 'text-sm'
                          } font-bold text-slate-900 leading-tight`}
                        >
                          {companyDisplay}
                        </h1>
                        {isFirstPage ? (
                          <>
                            <p className="text-[10px] font-semibold tracking-wide text-slate-700 uppercase mt-0.5">
                              {COMPANY_SUBTITLE}
                            </p>
                            {settings.companyAddress && (
                              <p className="text-[11px] text-slate-600 mt-0.5">
                                {settings.companyAddress}
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="text-[10px] text-slate-600">
                            Continuation — PO: <strong className="font-mono">{poNumber}</strong> · DN:{' '}
                            <strong className="font-mono">{dnNumber}</strong> · Date:{' '}
                            <strong className="font-mono">{formatDateDMY(receivedDate)}</strong>
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className={`${isFirstPage ? 'text-sm' : 'text-xs'} font-bold text-slate-900`}>
                        {isFirstPage
                          ? 'CONSOLIDATED MATERIAL RECEIPT REPORT (GRN)'
                          : 'CONSOLIDATED GRN (CONTINUED)'}
                      </p>
                      <p className="text-xs font-mono font-semibold text-teal-800 mt-0.5">
                        PO: {poNumber} · DN: {dnNumber}
                      </p>
                      <p className="text-[11px] font-mono text-slate-600 mt-0.5">
                        Date: {formatDateDMY(receivedDate)} · Page {pageIdx + 1} of {pages.length}
                      </p>
                    </div>
                  </div>

                  {/* ONE Common Header Box (Printed ONCE on Page 1 — NO separate boxes per GRN) */}
                  {isFirstPage && (
                    <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-2.5 text-xs">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5">
                        <div>
                          <span className="text-slate-500 block text-[11px]">Project Code</span>
                          <span className="font-mono font-semibold text-slate-900">
                            {projectCode}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[11px]">
                            PO Number / PO Date
                          </span>
                          <span className="font-mono font-semibold text-slate-900">
                            {poNumber} · {uniquePoDates.join(', ')}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[11px]">
                            DN Number / Received Date
                          </span>
                          <span className="font-mono font-semibold text-slate-900">
                            {dnNumber} · {formatDateDMY(receivedDate)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[11px]">MSR No.</span>
                          <span className="font-mono font-medium text-slate-900">
                            {uniqueMsrNos.join(', ') || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[11px]">Supplier</span>
                          <span className="font-medium text-slate-900">
                            {uniqueSuppliers.join(', ') || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[11px]">
                            Department / System
                          </span>
                          <span className="font-medium text-slate-900">
                            {uniqueDepts.join(', ')} · {uniqueSystems.join(', ')}
                          </span>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-600">
                        <span>
                          <strong className="text-slate-800">
                            Consolidated GRN Refs ({sortedReceipts.length}):
                          </strong>{' '}
                          <span className="font-mono">{consolidatedGrnRefs.join(', ')}</span>
                        </span>
                        <span className="font-mono font-semibold text-teal-800">
                          {sortedReceipts.length} Consolidated Line Item
                          {sortedReceipts.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* ONE Continuous Item Table Across All Consolidated GRNs */}
                  <table
                    className={`w-full border-collapse border border-slate-300 ${
                      isDense ? 'text-[10px]' : 'text-[11px]'
                    }`}
                  >
                    <thead>
                      <tr className="bg-slate-100 text-slate-800">
                        <th
                          className={`border border-slate-300 text-center w-9 ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          #
                        </th>
                        <th
                          className={`border border-slate-300 text-left ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          Item Code
                        </th>
                        <th
                          className={`border border-slate-300 text-left ${
                            isDense ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                          }`}
                        >
                          Description
                        </th>
                        <th
                          className={`border border-slate-300 text-left ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          Manufacturer
                        </th>
                        <th
                          className={`border border-slate-300 text-center ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          UOM
                        </th>
                        <th
                          className={`border border-slate-300 text-right ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          PO Qty
                        </th>
                        <th
                          className={`border border-slate-300 text-right ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          Stock IN Qty
                        </th>
                        <th
                          className={`border border-slate-300 text-right ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          Remaining PO
                        </th>
                        <th
                          className={`border border-slate-300 text-right ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          Unit Price
                        </th>
                        <th
                          className={`border border-slate-300 text-right ${
                            isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                          }`}
                        >
                          Batch Value
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageReceipts.map((rec, localIdx) => {
                        const continuousItemNo = startItemNo + localIdx;
                        const batchVal = round2(
                          (Number(rec.stockInQty) || 0) * (Number(rec.unitPrice) || 0)
                        );
                        return (
                          <tr key={rec.id} className="break-inside-avoid">
                            <td
                              className={`border border-slate-300 text-center font-mono font-semibold tabular-nums text-slate-700 ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {continuousItemNo}
                            </td>
                            <td
                              className={`border border-slate-300 font-mono whitespace-nowrap ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {rec.itemCode}
                            </td>
                            <td
                              className={`border border-slate-300 ${
                                isDense ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                              }`}
                            >
                              {cleanItemDescription(rec.itemDescription)}
                            </td>
                            <td
                              className={`border border-slate-300 ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {rec.manufacturer}
                            </td>
                            <td
                              className={`border border-slate-300 text-center whitespace-nowrap ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {rec.uom}
                            </td>
                            <td
                              className={`border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {formatQty(rec.poOrderQty)}
                            </td>
                            <td
                              className={`border border-slate-300 text-right font-mono font-bold tabular-nums whitespace-nowrap text-teal-900 ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {formatQty(rec.stockInQty)}
                            </td>
                            <td
                              className={`border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {formatQty(rec.remainingPoQtyAfter)}
                            </td>
                            <td
                              className={`border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {formatCurrency(rec.unitPrice, settings.currencySymbol)}
                            </td>
                            <td
                              className={`border border-slate-300 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                isDense ? 'px-1.5 py-1' : 'px-2 py-1.5'
                              }`}
                            >
                              {formatCurrency(batchVal, settings.currencySymbol)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {isLastPage && (
                      <tfoot>
                        <tr className="bg-slate-100 font-bold text-slate-900 break-inside-avoid">
                          <td
                            colSpan={6}
                            className={`border border-slate-300 text-right ${
                              isDense ? 'px-2 py-1.5' : 'px-2.5 py-2'
                            }`}
                          >
                            CONSOLIDATED TOTAL ({sortedReceipts.length} Item
                            {sortedReceipts.length === 1 ? '' : 's'})
                          </td>
                          <td
                            className={`border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap text-teal-900 ${
                              isDense ? 'px-1.5 py-1.5' : 'px-2 py-2'
                            }`}
                          >
                            {formatQty(totalStockInQty)}
                          </td>
                          <td
                            colSpan={2}
                            className={`border border-slate-300 text-right ${
                              isDense ? 'px-1.5 py-1.5' : 'px-2 py-2'
                            }`}
                          />
                          <td
                            className={`border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap ${
                              isDense ? 'px-1.5 py-1.5' : 'px-2 py-2'
                            }`}
                          >
                            {formatCurrency(totalBatchValue, settings.currencySymbol)}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>

                  {/* Consolidated Summary & ONE Single Signature Section (Displayed ONLY on Final Page) */}
                  {isLastPage && (
                    <>
                      <div className="flex flex-wrap justify-between gap-4 text-xs break-inside-avoid">
                        <div className="max-w-md space-y-1">
                          <div>
                            <span className="text-slate-500 font-medium">
                              PO Status After Receipt:
                            </span>{' '}
                            <span className="font-semibold text-slate-900">
                              {uniqueStatuses.join(', ')}
                            </span>
                          </div>
                          {uniqueRemarks.length > 0 && (
                            <p className="text-slate-600">
                              <span className="font-medium text-slate-800">Remarks:</span>{' '}
                              {uniqueRemarks.join(' | ')}
                            </p>
                          )}
                        </div>
                        <div className="space-y-1 text-right font-mono tabular-nums">
                          <div>
                            <span className="text-slate-500 font-sans mr-3">
                              Total Receipt Batch Value:
                            </span>
                            <span className="font-semibold text-slate-900">
                              {formatCurrency(totalBatchValue, settings.currencySymbol)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 font-sans mr-3">
                              Total Incl. VAT ({uniqueVatRates.join('/')}%):
                            </span>
                            <span className="font-bold text-slate-900">
                              {formatCurrency(totalGrandPoValue, settings.currencySymbol)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-8 pt-10 text-xs break-inside-avoid">
                        <div className="border-t border-slate-400 pt-2">
                          <p className="font-semibold text-slate-900">Storekeeper / Receiver</p>
                          <p className="text-slate-600 mt-0.5">
                            {uniqueReceivers.join(', ') || '—'}
                          </p>
                        </div>
                        <div className="border-t border-slate-400 pt-2">
                          <p className="font-semibold text-slate-900">Warehouse Manager</p>
                          <p className="text-slate-500 mt-0.5">Signature &amp; Date</p>
                        </div>
                        <div className="border-t border-slate-400 pt-2">
                          <p className="font-semibold text-slate-900">Project Manager</p>
                          <p className="text-slate-500 mt-0.5">Approval Signature</p>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Page Footer */}
                <div className="pt-3 mt-4 border-t border-slate-200 flex items-center justify-between gap-3 text-[10px] text-slate-500 shrink-0">
                  <div className="flex items-center gap-2">
                    <img
                      src={applicationLogo}
                      alt={COMPANY_NAME}
                      className="h-5 w-auto object-contain"
                    />
                    <span className="font-semibold text-slate-700">{companyDisplay}</span>
                  </div>
                  <span>
                    Official Inventory Control Voucher · Printed {formatDateDMY(new Date())} · Page{' '}
                    {pageIdx + 1} of {pages.length}
                  </span>
                </div>
              </section>
            </div>
          );
        })}
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
