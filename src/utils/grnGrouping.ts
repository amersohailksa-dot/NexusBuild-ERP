import { StockReceipt } from '../types/erp';
import { parseDateInputToISO, round2 } from './formatters';

export type ItemsPerPageSetting = 2 | 3 | 5 | 10 | 15 | 20 | 25 | 'ALL';

export interface ConsolidatedGrnGroup {
  key: string;
  projectId: string;
  projectCode: string;
  poNumber: string;
  dnNumber: string;
  receivedDateISO: string;
  receivedDateDisplaySource: string;
  supplierName: string;
  receipts: StockReceipt[];
  totalStockInQty: number;
  totalBatchValue: number;
}

function normStr(val?: string | null): string {
  return (val || '').trim().toUpperCase();
}

function normDateISO(val?: string | null): string {
  const iso = parseDateInputToISO(val);
  return iso || (val || '').trim();
}

/**
 * Unique consolidation key strictly requiring Project + PO Number + DN Number + Stock-in Date to all match.
 */
export function normalizeConsolidatedGrnKey(
  projectId: string,
  poNumber: string,
  dnNumber: string,
  receivedDate: string
): string {
  return [
    projectId.trim(),
    normStr(poNumber),
    normStr(dnNumber),
    normDateISO(receivedDate),
  ].join('__');
}

/**
 * Returns all StockReceipt entries matching the exact same Project, PO Number, DN Number, and Stock-in Date.
 * If any of PO Number, DN Number, or Stock-in Date is blank, falls back safely to the single target record.
 */
export function getConsolidatedGrnsForReceipt(
  receipts: StockReceipt[],
  target: Pick<StockReceipt, 'projectId' | 'poNumber' | 'dnNumber' | 'receivedDate'> & {
    id?: string;
  }
): StockReceipt[] {
  const cleanPo = normStr(target.poNumber);
  const cleanDn = normStr(target.dnNumber);
  const cleanDate = normDateISO(target.receivedDate);

  if (!cleanPo || !cleanDn || !cleanDate) {
    return target.id ? receipts.filter((r) => r.id === target.id) : [];
  }

  return receipts
    .filter(
      (r) =>
        r.projectId === target.projectId &&
        normStr(r.poNumber) === cleanPo &&
        normStr(r.dnNumber) === cleanDn &&
        normDateISO(r.receivedDate) === cleanDate
    )
    .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
}

/**
 * Groups receipts strictly by (Project, PO Number, DN Number, Stock-in Date).
 * Records differing on any of PO Number, DN Number, or Stock-in Date remain separate documents.
 */
export function groupReceiptsForConsolidatedGrn(
  receipts: StockReceipt[]
): ConsolidatedGrnGroup[] {
  const map = new Map<string, ConsolidatedGrnGroup>();
  const sorted = [...receipts].sort((a, b) => Number(a.serialNo) - Number(b.serialNo));

  for (const r of sorted) {
    const po = (r.poNumber || '').trim();
    const dn = (r.dnNumber || '').trim();
    const dateISO = normDateISO(r.receivedDate);
    if (!po || !dn || !dateISO) continue;

    const key = normalizeConsolidatedGrnKey(r.projectId, po, dn, dateISO);
    const batchVal = round2((Number(r.stockInQty) || 0) * (Number(r.unitPrice) || 0));
    const existing = map.get(key);

    if (existing) {
      existing.receipts.push(r);
      existing.totalStockInQty = round2(existing.totalStockInQty + (Number(r.stockInQty) || 0));
      existing.totalBatchValue = round2(existing.totalBatchValue + batchVal);
    } else {
      map.set(key, {
        key,
        projectId: r.projectId,
        projectCode: r.projectCode,
        poNumber: po,
        dnNumber: dn,
        receivedDateISO: dateISO,
        receivedDateDisplaySource: r.receivedDate || dateISO,
        supplierName: r.supplierName,
        receipts: [r],
        totalStockInQty: Number(r.stockInQty) || 0,
        totalBatchValue: batchVal,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const aSerial = Number(a.receipts[0]?.serialNo) || 0;
    const bSerial = Number(b.receipts[0]?.serialNo) || 0;
    return bSerial - aSerial;
  });
}

/**
 * Paginates consolidated item rows cleanly into A4 page chunks with continuous numbering.
 * When perPage is 'ALL', keeps up to 22 items on a single A4 page, or splits gracefully across pages if larger.
 */
export function paginateConsolidatedItems<T>(
  items: T[],
  perPage: ItemsPerPageSetting
): T[][] {
  if (items.length === 0) return [];
  if (perPage === 'ALL') {
    const autoMaxSinglePage = 22;
    if (items.length <= autoMaxSinglePage) {
      return [items];
    }
    const autoPages: T[][] = [];
    for (let i = 0; i < items.length; i += autoMaxSinglePage) {
      autoPages.push(items.slice(i, i + autoMaxSinglePage));
    }
    return autoPages;
  }
  const chunkSize = Math.max(1, Math.floor(perPage));
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    pages.push(items.slice(i, i + chunkSize));
  }
  return pages;
}
