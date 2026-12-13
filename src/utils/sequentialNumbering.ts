/**
 * Centralized dynamic continuous sequential row-numbering utilities.
 *
 * Ensures every table, report, search list, and export displays gap-free
 * sequential numbering (1, 2, 3, 4...) calculated dynamically from the active
 * filtered, sorted, and paginated dataset — without mutating stored database
 * IDs, reference codes, PO/DN/SIR numbers, or audit logs.
 */

export function getTotalPages(totalItems: number, pageSize: number): number {
  const safePageSize = Math.max(1, Math.floor(pageSize || 1));
  return Math.max(1, Math.ceil(Math.max(0, totalItems) / safePageSize));
}

export function clampPageNumber(
  currentPage: number,
  totalItems: number,
  pageSize: number
): number {
  const totalPages = getTotalPages(totalItems, pageSize);
  const safeCurrent = Math.max(1, Math.floor(currentPage || 1));
  return Math.min(safeCurrent, totalPages);
}

export function getSequentialSerialNumber(
  indexOnPage: number,
  currentPage = 1,
  pageSize = 0
): number {
  const safeIndex = Math.max(0, Math.floor(indexOnPage));
  if (!pageSize || pageSize <= 0) {
    return safeIndex + 1;
  }
  const safePage = Math.max(1, Math.floor(currentPage || 1));
  const safePageSize = Math.floor(pageSize);
  return (safePage - 1) * safePageSize + safeIndex + 1;
}

export interface SequentialRow<T> {
  item: T;
  serialNo: number;
  indexOnPage: number;
}

export function sliceWithSequentialNumbers<T>(
  items: readonly T[],
  currentPage: number,
  pageSize: number
): {
  safePage: number;
  totalPages: number;
  rows: Array<SequentialRow<T>>;
} {
  const safePageSize = Math.max(1, Math.floor(pageSize || 1));
  const totalPages = getTotalPages(items.length, safePageSize);
  const safePage = clampPageNumber(currentPage, items.length, safePageSize);
  const start = (safePage - 1) * safePageSize;
  const sliced = items.slice(start, start + safePageSize);
  return {
    safePage,
    totalPages,
    rows: sliced.map((item, indexOnPage) => ({
      item,
      serialNo: start + indexOnPage + 1,
      indexOnPage,
    })),
  };
}

export function withSequentialNumbers<T>(
  items: readonly T[],
  currentPage = 1,
  pageSize = 0
): Array<SequentialRow<T>> {
  return items.map((item, indexOnPage) => ({
    item,
    serialNo: getSequentialSerialNumber(indexOnPage, currentPage, pageSize),
    indexOnPage,
  }));
}
