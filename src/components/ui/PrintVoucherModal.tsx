import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Layers, Printer, X } from 'lucide-react';
import { applicationLogo, COMPANY_NAME, COMPANY_SUBTITLE, resolveCompanyName } from '../../config/branding';
import { StockIssue, StockReceipt, SystemSettings } from '../../types/erp';
import { useDateFormat } from '../../context/DateFormatContext';
import { cleanItemDescription, formatCurrency, formatDateDMY, formatQty, round2 } from '../../utils/formatters';

interface PrintVoucherModalProps {
  open: boolean;
  onClose: () => void;
  type: 'GRN' | 'SIR';
  receipt?: StockReceipt | null;
  issue?: StockIssue | null;
  issues?: StockIssue[] | null;
  settings: SystemSettings;
}

export const PrintVoucherModal: React.FC<PrintVoucherModalProps> = ({
  open,
  onClose,
  type,
  receipt,
  issue,
  issues,
  settings,
}) => {
  const logoRef = useRef<HTMLImageElement | null>(null);
  const [singleLineOnly, setSingleLineOnly] = useState(false);
  useDateFormat();

  const allSirLines = useMemo<StockIssue[]>(() => {
    if (issues && issues.length > 0) return issues;
    if (issue) return [issue];
    return [];
  }, [issues, issue]);

  useEffect(() => {
    setSingleLineOnly(false);
  }, [open, issue?.id, issues]);

  const displayedSirLines = useMemo<StockIssue[]>(() => {
    if (singleLineOnly && issue) return [issue];
    return allSirLines;
  }, [singleLineOnly, issue, allSirLines]);

  const primaryIssue = displayedSirLines[0] || null;
  const isVisible = open && ((type === 'GRN' && Boolean(receipt)) || (type === 'SIR' && Boolean(primaryIssue)));

  useEffect(() => {
    if (!isVisible) return;
    document.body.classList.add('printing-voucher');
    return () => {
      document.body.classList.remove('printing-voucher');
    };
  }, [isVisible]);

  if (!isVisible) return null;

  const uniqueSirNos = Array.from(new Set(displayedSirLines.map((l) => l.sirNo.trim()).filter(Boolean)));
  const uniqueProjects = Array.from(new Set(displayedSirLines.map((l) => l.projectCode.trim()).filter(Boolean)));
  const uniqueDates = Array.from(new Set(displayedSirLines.map((l) => formatDateDMY(l.issueDate)).filter(Boolean)));
  const uniqueLocations = Array.from(new Set(displayedSirLines.map((l) => l.issuedToLocation.trim()).filter(Boolean)));
  const uniqueRequesters = Array.from(new Set(displayedSirLines.map((l) => l.requestedBy.trim()).filter(Boolean)));
  const uniquePoRefs = Array.from(new Set(displayedSirLines.map((l) => l.poNumber.trim()).filter(Boolean)));
  const uniqueSuppliers = Array.from(new Set(displayedSirLines.map((l) => l.supplierName.trim()).filter(Boolean)));
  const uniqueNotes = Array.from(new Set(displayedSirLines.map((l) => (l.stockReturnNote || '').trim()).filter(Boolean)));

  const totalOutQty = round2(displayedSirLines.reduce((s, l) => s + (Number(l.stockOutQty) || 0), 0));
  const totalReturnedQty = round2(displayedSirLines.reduce((s, l) => s + (Number(l.returnedQty) || 0), 0));
  const totalIssueValue = round2(displayedSirLines.reduce((s, l) => s + (Number(l.totalAmount) || 0), 0));

  const sirDisplayLabel =
    uniqueSirNos.length <= 1 ? uniqueSirNos[0] || '—' : `${uniqueSirNos[0]} (+${uniqueSirNos.length - 1} more)`;

  const handlePrint = () => {
    const img = logoRef.current;
    if (img && !img.complete) {
      img.onload = () => window.print();
      return;
    }
    window.print();
  };

  const content = (
    <div className="voucher-print-portal fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto print:static print:inset-auto print:bg-white print:p-0 print:block">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl max-w-4xl w-full overflow-hidden print:border-0 print:shadow-none print:max-w-none print:w-full print:rounded-none my-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-b border-slate-200 bg-slate-50 no-print">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {type === 'GRN'
                ? 'Printable Material Receipt Report (GRN)'
                : displayedSirLines.length > 1
                ? `Printable Multi-Line Stock Issue Voucher (${displayedSirLines.length} Lines)`
                : 'Printable Stock Issue Voucher (SIR)'}
            </h3>
            {type === 'SIR' && issue && allSirLines.length > 1 && (
              <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSingleLineOnly(false)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    !singleLineOnly ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  Combined SIR ({allSirLines.length} Lines)
                </button>
                <button
                  type="button"
                  onClick={() => setSingleLineOnly(true)}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    singleLineOnly ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Single Selected Line
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Voucher
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              aria-label="Close print preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-8 text-slate-900 text-sm space-y-5 print:p-3 print:space-y-4">
          {/* Header with MEP Specialized Systems Logo */}
          <div className="flex items-center justify-between gap-4 border-b-2 border-slate-900 pb-3.5">
            <div className="flex items-center gap-4 min-w-0">
              <img
                ref={logoRef}
                src={applicationLogo}
                alt={COMPANY_NAME}
                className="h-14 w-auto max-w-[180px] object-contain shrink-0"
              />
              <div className="min-w-0">
                <h1 className="text-lg font-bold text-slate-900 leading-tight">
                  {resolveCompanyName(settings.companyName)}
                </h1>
                <p className="text-[11px] font-semibold tracking-wide text-slate-700 uppercase mt-0.5">
                  {COMPANY_SUBTITLE}
                </p>
                {settings.companyAddress && <p className="text-xs text-slate-600 mt-0.5">{settings.companyAddress}</p>}
              </div>
            </div>
            <div className="text-right shrink-0">
              <p className="text-base font-bold text-slate-900">
                {type === 'GRN' ? 'MATERIAL RECEIPT REPORT' : 'STOCK ISSUE VOUCHER (SIR)'}
              </p>
              <p className="text-xs font-mono font-semibold text-teal-800 mt-1">
                {type === 'GRN' ? `DN: ${receipt?.dnNumber}` : `SIR: ${sirDisplayLabel}`}
              </p>
              <p className="text-[11px] font-mono text-slate-600 mt-0.5">
                {type === 'GRN'
                  ? `Ref: ${receipt?.txRef}`
                  : displayedSirLines.length > 1
                  ? `${displayedSirLines.length} Line Items · Ref: ${primaryIssue?.txRef}`
                  : `Ref: ${primaryIssue?.txRef}`}
              </p>
            </div>
          </div>

          {type === 'GRN' && receipt && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs border border-slate-200 rounded-lg p-4 bg-slate-50/50">
                <div>
                  <span className="text-slate-500 block">Project Code</span>
                  <span className="font-mono font-semibold text-slate-900">{receipt.projectCode}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">PO Number / Date</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {receipt.poNumber} · {formatDateDMY(receipt.poDate)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">DN Number / Received Date</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {receipt.dnNumber} · {formatDateDMY(receipt.receivedDate)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">MSR No.</span>
                  <span className="font-mono font-medium text-slate-900">{receipt.msrNo}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Supplier</span>
                  <span className="font-medium text-slate-900">{receipt.supplierName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Department / System</span>
                  <span className="font-medium text-slate-900">
                    {receipt.department} · {receipt.relevantSystem}
                  </span>
                </div>
              </div>

              <table className="w-full border-collapse border border-slate-300 text-xs">
                <thead className="print:table-header-group">
                  <tr className="bg-slate-100 text-slate-800">
                    <th className="border border-slate-300 px-3 py-2 text-left">Item Code</th>
                    <th className="border border-slate-300 px-3 py-2 text-left">Description</th>
                    <th className="border border-slate-300 px-3 py-2 text-left">Manufacturer</th>
                    <th className="border border-slate-300 px-3 py-2 text-center">UOM</th>
                    <th className="border border-slate-300 px-3 py-2 text-right">PO Qty</th>
                    <th className="border border-slate-300 px-3 py-2 text-right">Stock IN Qty</th>
                    <th className="border border-slate-300 px-3 py-2 text-right">Remaining PO</th>
                    <th className="border border-slate-300 px-3 py-2 text-right">Unit Price</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="break-inside-avoid">
                    <td className="border border-slate-300 px-3 py-2 font-mono">{receipt.itemCode}</td>
                    <td className="border border-slate-300 px-3 py-2">{cleanItemDescription(receipt.itemDescription)}</td>
                    <td className="border border-slate-300 px-3 py-2">{receipt.manufacturer}</td>
                    <td className="border border-slate-300 px-3 py-2 text-center">{receipt.uom}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-mono tabular-nums">
                      {formatQty(receipt.poOrderQty)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-mono font-bold tabular-nums">
                      {formatQty(receipt.stockInQty)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-mono tabular-nums">
                      {formatQty(receipt.remainingPoQtyAfter)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2 text-right font-mono tabular-nums">
                      {formatCurrency(receipt.unitPrice, settings.currencySymbol)}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex flex-wrap justify-between gap-4 text-xs">
                <div className="max-w-md">
                  <span className="text-slate-500 font-medium">PO Status After Receipt:</span>{' '}
                  <span className="font-semibold text-slate-900">{receipt.poStatusAfter}</span>
                  {receipt.remarks && (
                    <p className="mt-1 text-slate-600">
                      <span className="font-medium">Remarks:</span> {receipt.remarks}
                    </p>
                  )}
                </div>
                <div className="space-y-1 text-right font-mono tabular-nums">
                  <div>
                    <span className="text-slate-500 font-sans mr-3">Receipt Batch Value:</span>
                    <span className="font-semibold">
                      {formatCurrency(receipt.stockInQty * receipt.unitPrice, settings.currencySymbol)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans mr-3">PO Grand Total (incl. {receipt.vatRate}% VAT):</span>
                    <span className="font-bold text-slate-900">
                      {formatCurrency(receipt.grandTotalAmount, settings.currencySymbol)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-8 pt-10 text-xs break-inside-avoid">
                <div className="border-t border-slate-400 pt-2">
                  <p className="font-semibold">Storekeeper / Receiver</p>
                  <p className="text-slate-600 mt-0.5">{receipt.receivedByName}</p>
                </div>
                <div className="border-t border-slate-400 pt-2">
                  <p className="font-semibold">Warehouse Manager</p>
                  <p className="text-slate-500 mt-0.5">Signature &amp; Date</p>
                </div>
                <div className="border-t border-slate-400 pt-2">
                  <p className="font-semibold">Project Manager</p>
                  <p className="text-slate-500 mt-0.5">Approval Signature</p>
                </div>
              </div>
            </>
          )}

          {type === 'SIR' && primaryIssue && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 text-xs border border-slate-200 rounded-lg p-3.5 bg-slate-50/50 break-inside-avoid">
                <div>
                  <span className="text-slate-500 block">Project Code</span>
                  <span className="font-mono font-semibold text-slate-900">{uniqueProjects.join(', ')}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">SIR Number</span>
                  <span className="font-mono font-semibold text-slate-900">{uniqueSirNos.join(', ')}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Date of Issue</span>
                  <span className="font-mono font-semibold text-slate-900">{uniqueDates.join(', ')}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Issued To Location</span>
                  <span className="font-medium text-slate-900">{uniqueLocations.join(', ')}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Requested By</span>
                  <span className="font-medium text-slate-900">{uniqueRequesters.join(', ')}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">PO Reference / Supplier</span>
                  <span className="font-mono font-medium text-slate-900">
                    {uniquePoRefs.length <= 2 ? uniquePoRefs.join(', ') : `${uniquePoRefs.length} POs`} ·{' '}
                    {uniqueSuppliers.length <= 2 ? uniqueSuppliers.join(', ') : `${uniqueSuppliers.length} Suppliers`}
                  </span>
                </div>
              </div>

              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <thead className="print:table-header-group">
                  <tr className="bg-slate-100 text-slate-800">
                    <th className="border border-slate-300 px-2 py-1.5 text-center w-9">#</th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-left">Item Code</th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-left">Item Description</th>
                    <th className="border border-slate-300 px-2 py-1.5 text-left">PO No.</th>
                    <th className="border border-slate-300 px-2 py-1.5 text-left">Supplier</th>
                    <th className="border border-slate-300 px-2 py-1.5 text-center">UOM</th>
                    <th className="border border-slate-300 px-2 py-1.5 text-right">Unit Price</th>
                    <th className="border border-slate-300 px-2 py-1.5 text-right">Stock Out Qty</th>
                    <th className="border border-slate-300 px-2 py-1.5 text-right">Returned</th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-right">Total Value</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedSirLines.map((line, index) => (
                    <tr key={line.id || `${line.itemCode}-${index}`} className="break-inside-avoid">
                      <td className="border border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums text-slate-600">
                        {index + 1}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-1.5 font-mono whitespace-nowrap">
                        {line.itemCode}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-1.5">
                        {cleanItemDescription(line.itemDescription)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 font-mono whitespace-nowrap">
                        {line.poNumber}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5">{line.supplierName}</td>
                      <td className="border border-slate-300 px-2 py-1.5 text-center whitespace-nowrap">{line.uom}</td>
                      <td className="border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatCurrency(line.unitPrice, settings.currencySymbol)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {formatQty(line.stockOutQty)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatQty(line.returnedQty)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {formatCurrency(line.totalAmount, settings.currencySymbol)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 font-bold text-slate-900 break-inside-avoid">
                    <td colSpan={7} className="border border-slate-300 px-2.5 py-2 text-right">
                      TOTAL ({displayedSirLines.length} Line Item{displayedSirLines.length === 1 ? '' : 's'})
                    </td>
                    <td className="border border-slate-300 px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatQty(totalOutQty)}
                    </td>
                    <td className="border border-slate-300 px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatQty(totalReturnedQty)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(totalIssueValue, settings.currencySymbol)}
                    </td>
                  </tr>
                </tfoot>
              </table>

              {uniqueNotes.length > 0 && (
                <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 break-inside-avoid">
                  <span className="font-semibold text-slate-900">Remarks / Site Issue Notes:</span>{' '}
                  {uniqueNotes.join(' | ')}
                </div>
              )}

              <div className="grid grid-cols-3 gap-8 pt-8 text-xs break-inside-avoid">
                <div className="border-t border-slate-400 pt-2">
                  <p className="font-semibold">Issued By (Store)</p>
                  <p className="text-slate-600 mt-0.5">{primaryIssue.issuedByName}</p>
                </div>
                <div className="border-t border-slate-400 pt-2">
                  <p className="font-semibold">Received By (Site)</p>
                  <p className="text-slate-600 mt-0.5">{uniqueRequesters.join(', ')}</p>
                </div>
                <div className="border-t border-slate-400 pt-2">
                  <p className="font-semibold">Site Engineer Approval</p>
                  <p className="text-slate-500 mt-0.5">Signature &amp; Date</p>
                </div>
              </div>
            </>
          )}

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3 text-[10px] text-slate-500 break-inside-avoid">
            <div className="flex items-center gap-2">
              <img src={applicationLogo} alt={COMPANY_NAME} className="h-5 w-auto object-contain" />
              <span className="font-semibold text-slate-700">{resolveCompanyName(settings.companyName)}</span>
            </div>
            <span>Official Inventory Control Voucher · Printed {formatDateDMY(new Date())}</span>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
