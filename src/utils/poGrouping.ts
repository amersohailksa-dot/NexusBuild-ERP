import { POStatus, PurchaseOrderLine } from '../types/erp';
import { cleanItemDescription, round2 } from './formatters';

export interface PoStatusGroup {
  key: string;
  projectId: string;
  projectCode: string;
  poNumber: string;
  poDate: string;
  msrNo: string;
  supplierName: string;
  lineItems: PurchaseOrderLine[];
  lineItemCount: number;
  itemsSummary: string;
  poOrderQty: number;
  totalReceivedQty: number;
  remainingPoQty: number;
  totalAmount: number;
  vatAmount: number;
  grandTotalAmount: number;
  poStatus: POStatus;
  minSerialNo: number;
}

export function getPoGroupKey(projectId: string, poNumber: string): string {
  return `${(projectId || '').trim()}__${(poNumber || '').trim().toUpperCase()}`;
}

export function aggregatePoGroupStatus(lines: Pick<PurchaseOrderLine, 'poStatus' | 'totalReceivedQty' | 'remainingPoQty'>[]): POStatus {
  if (lines.length === 0) return 'Pending';
  const allFullyReceived = lines.every(
    (l) => l.poStatus === 'Fully Received' || (l.remainingPoQty <= 0 && l.totalReceivedQty > 0)
  );
  if (allFullyReceived) return 'Fully Received';

  const anyReceivedOrPartial = lines.some(
    (l) =>
      l.totalReceivedQty > 0 ||
      l.poStatus === 'Partially Received' ||
      l.poStatus === 'Fully Received'
  );
  if (anyReceivedOrPartial) return 'Partially Received';

  return 'Pending';
}

export function groupPurchaseOrders(
  poLines: PurchaseOrderLine[],
  projectLabelById?: Map<string, string>
): PoStatusGroup[] {
  const map = new Map<string, PurchaseOrderLine[]>();

  for (const line of poLines) {
    const key = getPoGroupKey(line.projectId, line.poNumber);
    const bucket = map.get(key);
    if (bucket) {
      bucket.push(line);
    } else {
      map.set(key, [line]);
    }
  }

  const groups: PoStatusGroup[] = [];

  for (const [key, rawLines] of map.entries()) {
    const lineItems = [...rawLines].sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
    const first = lineItems[0];

    const dates = lineItems
      .map((l) => (l.poDate || '').trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    const msrs = Array.from(new Set(lineItems.map((l) => (l.msrNo || '').trim()).filter(Boolean)));
    const suppliers = Array.from(new Set(lineItems.map((l) => (l.supplierName || '').trim()).filter(Boolean)));

    const itemsSummary = lineItems
      .map((l) => {
        const desc = cleanItemDescription(l.itemDescription);
        const shortDesc = desc.length > 36 ? `${desc.slice(0, 33)}...` : desc;
        return `${l.itemCode} (${shortDesc})`;
      })
      .join('; ');

    const poOrderQty = round2(lineItems.reduce((s, l) => s + (Number(l.poOrderQty) || 0), 0));
    const totalReceivedQty = round2(lineItems.reduce((s, l) => s + (Number(l.totalReceivedQty) || 0), 0));
    const remainingPoQty = round2(lineItems.reduce((s, l) => s + (Number(l.remainingPoQty) || 0), 0));
    const totalAmount = round2(lineItems.reduce((s, l) => s + (Number(l.totalAmount) || 0), 0));
    const vatAmount = round2(lineItems.reduce((s, l) => s + (Number(l.vatAmount) || 0), 0));
    const grandTotalAmount = round2(lineItems.reduce((s, l) => s + (Number(l.grandTotalAmount) || 0), 0));
    const minSerialNo = Math.min(...lineItems.map((l) => Number(l.serialNo) || 0));

    groups.push({
      key,
      projectId: first.projectId,
      projectCode: projectLabelById?.get(first.projectId) || first.projectCode,
      poNumber: (first.poNumber || '').trim(),
      poDate: dates[0] || '',
      msrNo: msrs.join(', '),
      supplierName: suppliers.join(', '),
      lineItems,
      lineItemCount: lineItems.length,
      itemsSummary,
      poOrderQty,
      totalReceivedQty,
      remainingPoQty,
      totalAmount,
      vatAmount,
      grandTotalAmount,
      poStatus: aggregatePoGroupStatus(lineItems),
      minSerialNo,
    });
  }

  return groups.sort((a, b) => a.minSerialNo - b.minSerialNo);
}
