export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function round4(val: number): number {
  return Math.round((val + Number.EPSILON) * 10000) / 10000;
}

export function formatCurrency(amount: number, currencySymbol = 'SAR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${currencySymbol} ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatQty(qty: number): string {
  const safe = Number.isFinite(qty) ? qty : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function safeEmailId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

export function sanitizeDocId(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export function generateTxRef(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export function generateNextItemCode(existingCodes: string[]): string {
  let maxNum = 0;
  for (const code of existingCodes) {
    const match = code.match(/(\d+)$/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `MAT-${String(maxNum + 1).padStart(4, '0')}`;
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

import type { ErpDateFormat } from '../types/erp';

export const DATE_FORMAT_STORAGE_CACHE_KEY = 'erp_saved_date_format_cache';
export const DEFAULT_ERP_DATE_FORMAT: ErpDateFormat = 'DD-MMM-YYYY';

export interface DateFormatOptionMeta {
  id: ErpDateFormat;
  label: string;
  example: string;
  placeholder: string;
  hint: string;
  separator: '-' | '/';
  maxLength: number;
}

export const DATE_FORMAT_OPTIONS: DateFormatOptionMeta[] = [
  {
    id: 'DD-MMM-YYYY',
    label: 'DD-MMM-YYYY (Default)',
    example: '06-Dec-2026',
    placeholder: 'DD-MMM-YYYY',
    hint: 'Day-MonthName-Year (e.g., 06-Dec-2026)',
    separator: '-',
    maxLength: 11,
  },
  {
    id: 'DD-MM-YYYY',
    label: 'DD-MM-YYYY',
    example: '06-12-2026',
    placeholder: 'DD-MM-YYYY',
    hint: 'Day-Month-Year numeric (e.g., 06-12-2026)',
    separator: '-',
    maxLength: 10,
  },
  {
    id: 'DD/MMM/YYYY',
    label: 'DD/MMM/YYYY',
    example: '06/Dec/2026',
    placeholder: 'DD/MMM/YYYY',
    hint: 'Day/MonthName/Year (e.g., 06/Dec/2026)',
    separator: '/',
    maxLength: 11,
  },
  {
    id: 'DD/MM/YYYY',
    label: 'DD/MM/YYYY',
    example: '06/12/2026',
    placeholder: 'DD/MM/YYYY',
    hint: 'Day/Month/Year numeric (e.g., 06/12/2026)',
    separator: '/',
    maxLength: 10,
  },
  {
    id: 'MM-DD-YYYY',
    label: 'MM-DD-YYYY',
    example: '12-06-2026',
    placeholder: 'MM-DD-YYYY',
    hint: 'Month-Day-Year numeric (e.g., 12-06-2026)',
    separator: '-',
    maxLength: 10,
  },
  {
    id: 'YYYY-MM-DD',
    label: 'YYYY-MM-DD',
    example: '2026-12-06',
    placeholder: 'YYYY-MM-DD',
    hint: 'ISO Year-Month-Day (e.g., 2026-12-06)',
    separator: '-',
    maxLength: 10,
  },
];

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function isValidErpDateFormat(value: unknown): value is ErpDateFormat {
  return (
    value === 'DD-MMM-YYYY' ||
    value === 'DD-MM-YYYY' ||
    value === 'DD/MMM/YYYY' ||
    value === 'DD/MM/YYYY' ||
    value === 'MM-DD-YYYY' ||
    value === 'YYYY-MM-DD'
  );
}

export function readCachedDateFormat(): ErpDateFormat {
  try {
    if (typeof localStorage !== 'undefined') {
      const cached = localStorage.getItem(DATE_FORMAT_STORAGE_CACHE_KEY);
      if (isValidErpDateFormat(cached)) return cached;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ERP_DATE_FORMAT;
}

let activeDateFormat: ErpDateFormat = readCachedDateFormat();

export function getActiveDateFormat(): ErpDateFormat {
  return activeDateFormat;
}

export function setActiveDateFormat(format: ErpDateFormat): void {
  const safe = isValidErpDateFormat(format) ? format : DEFAULT_ERP_DATE_FORMAT;
  activeDateFormat = safe;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DATE_FORMAT_STORAGE_CACHE_KEY, safe);
    }
  } catch {
    // ignore storage errors
  }
}

export function getDateFormatMeta(format?: ErpDateFormat): DateFormatOptionMeta {
  const target = format && isValidErpDateFormat(format) ? format : activeDateFormat;
  return DATE_FORMAT_OPTIONS.find((opt) => opt.id === target) || DATE_FORMAT_OPTIONS[0];
}

export type DateLikeInput = string | number | Date | { toDate?: () => Date } | null | undefined;

function isValidCalendarYMD(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const test = new Date(year, month - 1, day);
  return (
    test.getFullYear() === year &&
    test.getMonth() === month - 1 &&
    test.getDate() === day
  );
}

export function parseToDateParts(
  value: DateLikeInput,
  options?: { preferMonthFirst?: boolean }
): { year: number; month: number; day: number } | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'object' && !(value instanceof Date)) {
    if (typeof value.toDate === 'function') {
      try {
        const dt = value.toDate();
        if (dt instanceof Date && !Number.isNaN(dt.getTime())) {
          return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return { year: value.getFullYear(), month: value.getMonth() + 1, day: value.getDate() };
  }

  // Handle Excel numeric date serial (e.g. 46000)
  if (typeof value === 'number' && Number.isFinite(value) && value > 1000 && value < 2958466) {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const dt = new Date(excelEpoch + Math.round(value) * 86400000);
    if (!Number.isNaN(dt.getTime())) {
      return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
    }
  }

  const raw = String(value).trim();
  if (!raw) return null;

  // Excel serial string (5 digits)
  if (/^\d{5}$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 1000 && serial < 2958466) {
      const excelEpoch = Date.UTC(1899, 11, 30);
      const dt = new Date(excelEpoch + serial * 86400000);
      if (!Number.isNaN(dt.getTime())) {
        return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
      }
    }
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD (optionally with time component)
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarYMD(y, m, d)) return { year: y, month: m, day: d };
  }

  // Named month: DD-MMM-YYYY, DD/MMM/YYYY, DD MMM YYYY (case-insensitive, optional time)
  const dNamedMatch = raw.match(/^(\d{1,2})[-/.\s]([A-Za-z]{3,9})[-/.\s](\d{4})(?:[\s,T].*)?$/);
  if (dNamedMatch) {
    const d = Number(dNamedMatch[1]);
    const m = MONTH_NAME_TO_NUMBER[dNamedMatch[2].toLowerCase()];
    const y = Number(dNamedMatch[3]);
    if (m && isValidCalendarYMD(y, m, d)) return { year: y, month: m, day: d };
  }

  // Named month: MMM-DD-YYYY or MMM DD, YYYY
  const mNamedMatch = raw.match(/^([A-Za-z]{3,9})[-/\s](\d{1,2})(?:,\s*|\s+|[-/])(\d{4})(?:[\s,T].*)?$/);
  if (mNamedMatch) {
    const m = MONTH_NAME_TO_NUMBER[mNamedMatch[1].toLowerCase()];
    const d = Number(mNamedMatch[2]);
    const y = Number(mNamedMatch[3]);
    if (m && isValidCalendarYMD(y, m, d)) return { year: y, month: m, day: d };
  }

  // Numeric XX-YY-YYYY or XX/YY/YYYY or XX.YY.YYYY
  const numericMatch = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[\s,T].*)?$/);
  if (numericMatch) {
    const first = Number(numericMatch[1]);
    const second = Number(numericMatch[2]);
    const y = Number(numericMatch[3]);
    const preferMonthFirst = options?.preferMonthFirst ?? activeDateFormat === 'MM-DD-YYYY';
    if (preferMonthFirst) {
      if (isValidCalendarYMD(y, first, second)) return { year: y, month: first, day: second };
      if (isValidCalendarYMD(y, second, first)) return { year: y, month: second, day: first };
    } else {
      if (isValidCalendarYMD(y, second, first)) return { year: y, month: second, day: first };
      if (isValidCalendarYMD(y, first, second)) return { year: y, month: first, day: second };
    }
  }

  // Fallback standard Date parse
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return { year: parsed.getFullYear(), month: parsed.getMonth() + 1, day: parsed.getDate() };
  }

  return null;
}

export function formatDatePartsWithPattern(
  parts: { year: number; month: number; day: number },
  format: ErpDateFormat = activeDateFormat
): string {
  const dd = String(parts.day).padStart(2, '0');
  const mm = String(parts.month).padStart(2, '0');
  const mmm = SHORT_MONTH_NAMES[parts.month - 1] || mm;
  const yyyy = String(parts.year).padStart(4, '0');

  switch (format) {
    case 'DD-MMM-YYYY':
      return `${dd}-${mmm}-${yyyy}`;
    case 'DD/MMM/YYYY':
      return `${dd}/${mmm}/${yyyy}`;
    case 'DD-MM-YYYY':
      return `${dd}-${mm}-${yyyy}`;
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'MM-DD-YYYY':
      return `${mm}-${dd}-${yyyy}`;
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    default:
      return `${dd}-${mmm}-${yyyy}`;
  }
}

export function parseDateInputToISO(value: DateLikeInput): string {
  const parts = parseToDateParts(value);
  if (!parts) return typeof value === 'string' ? value.trim() : '';
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function formatISOToDMY(value: DateLikeInput, formatOverride?: ErpDateFormat): string {
  const parts = parseToDateParts(value);
  if (!parts) return typeof value === 'string' ? value.trim() : '';
  return formatDatePartsWithPattern(parts, formatOverride || activeDateFormat);
}

export function formatDateDMY(
  value: DateLikeInput,
  fallback = '—',
  formatOverride?: ErpDateFormat
): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string' && !value.trim()) return fallback;
  const parts = parseToDateParts(value);
  if (!parts) {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }
  return formatDatePartsWithPattern(parts, formatOverride || activeDateFormat);
}

export function formatDateTimeDMY(
  value: DateLikeInput,
  fallback = '—',
  formatOverride?: ErpDateFormat
): string {
  if (value === null || value === undefined) return fallback;
  const targetFormat = formatOverride || activeDateFormat;
  let dt: Date | null = null;
  if (typeof value === 'object' && !(value instanceof Date)) {
    if (typeof value.toDate === 'function') {
      try {
        dt = value.toDate();
      } catch {
        dt = null;
      }
    }
  } else if (value instanceof Date) {
    dt = value;
  } else if (typeof value === 'string' || typeof value === 'number') {
    const trimmed = String(value).trim();
    const hasExplicitTime =
      typeof value === 'string' && (/[T\s]\d{1,2}:\d{2}/.test(trimmed) || /\d{1,2}:\d{2}:\d{2}/.test(trimmed));
    if (hasExplicitTime) {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        dt = parsed;
      }
    }
    if (!dt) {
      const parts = parseToDateParts(value);
      if (parts) {
        return formatDatePartsWithPattern(parts, targetFormat);
      }
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        dt = parsed;
      }
    }
  }

  if (!dt || Number.isNaN(dt.getTime())) return fallback;
  const datePart = formatDatePartsWithPattern(
    { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() },
    targetFormat
  );
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const ss = String(dt.getSeconds()).padStart(2, '0');
  return `${datePart}, ${hh}:${mm}:${ss}`;
}

export function formatYearMonthDisplay(ym: string, formatOverride?: ErpDateFormat): string {
  const match = (ym || '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return ym || 'Unknown';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const monthShort = SHORT_MONTH_NAMES[monthIdx] || match[2];
  const target = formatOverride || activeDateFormat;
  switch (target) {
    case 'DD-MMM-YYYY':
      return `${monthShort}-${year}`;
    case 'DD/MMM/YYYY':
      return `${monthShort}/${year}`;
    case 'DD/MM/YYYY':
      return `${match[2]}/${year}`;
    case 'YYYY-MM-DD':
      return `${year}-${match[2]}`;
    default:
      return `${match[2]}-${year}`;
  }
}

export function sanitizeDateForFilename(dateLabel: string): string {
  return (dateLabel || '').replace(/[/\\:*?"<>|]+/g, '-');
}

export function getYearMonthKey(value?: string | null): string {
  const parts = parseToDateParts(value);
  if (!parts) {
    const raw = (value || '').trim();
    return raw ? raw.slice(0, 7) : 'Unknown';
  }
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}`;
}

export function getExpiryState(
  expiryDate: string | undefined,
  warningDays: number
): 'none' | 'expired' | 'near' | 'ok' {
  if (!expiryDate) return 'none';
  const parts = parseToDateParts(expiryDate);
  if (!parts) return 'none';
  const exp = new Date(parts.year, parts.month - 1, parts.day);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  exp.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'expired';
  if (diffDays <= warningDays) return 'near';
  return 'ok';
}

export function truncateStr(val: string | undefined, maxLen: number): string {
  if (!val) return '';
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

/**
 * Removes artificial list-numbering prefixes 1–24 (e.g., "1. ", "1.Pipe", "04) ", "(12) ", "12: ", "24 - ")
 * from item descriptions while preserving legitimate measurements and product identifiers such as
 * "28mm", "4C x 16mm", "24V", "100A", "1.5mm", "2.5mm²", "1/2\"", "2-Way", and "3-Phase",
 * and leaving serialNo untouched.
 */
export function cleanItemDescription(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed
    .replace(
      /^(?:\((?:0?[1-9]|1\d|2[0-4])\)\s*|0?(?:[1-9]|1\d|2[0-4])(?:\s*[.):]\s+|\s*[.):]\s*(?=[A-Za-z])|\s+-\s+|\s*-\s+(?=[A-Za-z0-9])))/,
      ''
    )
    .trim();
}
