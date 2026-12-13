import { PoSerialLease } from '../types/erp';

export const PO_SERIAL_LEASE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_PO_SERIAL_LEASES = 45; // Strictly below Firestore rule cap of 50
export const PO_SERIAL_LOOKAHEAD = 5; // Probe at most 5 candidate slots to minimize Firestore read units


export function normalizeLeasesMap(raw: unknown): Record<string, PoSerialLease> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, PoSerialLease> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const item = v as Record<string, unknown>;
    const serialNo = Number(item.serialNo);
    const expiresAtMs = Number(item.expiresAtMs);
    const uid = typeof item.uid === 'string' ? item.uid : '';
    if (Number.isFinite(serialNo) && serialNo >= 1 && Number.isFinite(expiresAtMs) && uid) {
      result[k] = { serialNo: Math.floor(serialNo), uid, expiresAtMs };
    }
  }
  return result;
}

export function prunePoSerialLeases(
  leases: Record<string, PoSerialLease>,
  nowMs: number,
  excludeLeaseId?: string
): Record<string, PoSerialLease> {
  const activeEntries = Object.entries(leases)
    .filter(([id, lease]) => id !== excludeLeaseId && lease.expiresAtMs > nowMs && lease.serialNo >= 1)
    .sort((a, b) => a[1].expiresAtMs - b[1].expiresAtMs);

  const bounded =
    activeEntries.length > MAX_PO_SERIAL_LEASES
      ? activeEntries.slice(activeEntries.length - MAX_PO_SERIAL_LEASES)
      : activeEntries;

  const out: Record<string, PoSerialLease> = {};
  for (const [id, lease] of bounded) {
    out[id] = lease;
  }
  return out;
}

export function getHighestLeasedSerial(leases: Record<string, PoSerialLease>): number {
  let max = 0;
  for (const lease of Object.values(leases)) {
    if (lease.serialNo > max) max = lease.serialNo;
  }
  return max;
}

export function isSerialClaimedByOtherLease(
  serialNo: number,
  leases: Record<string, PoSerialLease>,
  ownLeaseId?: string
): boolean {
  for (const [id, lease] of Object.entries(leases)) {
    if (id !== ownLeaseId && lease.serialNo === serialNo) {
      return true;
    }
  }
  return false;
}

export function normalizeActiveSerialSet(activeSerials: Iterable<number>): {
  activeSet: Set<number>;
  activeMax: number;
} {
  const activeSet = new Set<number>();
  let activeMax = 0;
  for (const raw of activeSerials) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1) {
      activeSet.add(n);
      if (n > activeMax) activeMax = n;
    }
  }
  return { activeSet, activeMax };
}

export function getMaxActivePoSerial(activeSerials: Iterable<number>): number {
  return normalizeActiveSerialSet(activeSerials).activeMax;
}

export function parsePositivePoSerial(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
  }
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 1 ? raw : null;
  }
  return null;
}

/**
 * Computes the next PO Serial No. strictly from existing active PO records in the
 * database (`max(activeSerials) + 1`), skipping any active serial or live session lease.
 * Never depends on deleted/stale global monotonic counters.
 */
export function computeReservationBaseCandidate(params: {
  activeSerials: Iterable<number>;
  activeLeases: Record<string, PoSerialLease>;
  ownLeaseId?: string;
}): number {
  const { activeSet, activeMax } = normalizeActiveSerialSet(params.activeSerials);
  let candidate = activeMax + 1;
  while (
    activeSet.has(candidate) ||
    isSerialClaimedByOtherLease(candidate, params.activeLeases, params.ownLeaseId)
  ) {
    candidate += 1;
  }
  return candidate;
}

export function validateRequestedPoSerial(params: {
  requestedSerial: unknown;
  activeSerials: Iterable<number>;
  otherActiveLeases: Record<string, PoSerialLease>;
  ownLeaseId?: string;
}): { valid: true; serialNo: number } | { valid: false; error: string } {
  const parsed = parsePositivePoSerial(params.requestedSerial);
  if (parsed === null) {
    return {
      valid: false,
      error: 'PO Serial No. must be a positive whole integer (1, 2, 3...).',
    };
  }

  const { activeSet } = normalizeActiveSerialSet(params.activeSerials);
  if (activeSet.has(parsed)) {
    return {
      valid: false,
      error: `PO Serial No. ${parsed} already exists in this project's active Stock Update records. Choose an unused number.`,
    };
  }

  if (isSerialClaimedByOtherLease(parsed, params.otherActiveLeases, params.ownLeaseId)) {
    return {
      valid: false,
      error: `PO Serial No. ${parsed} is currently reserved by another active user session. Choose an unused number.`,
    };
  }

  return { valid: true, serialNo: parsed };
}

export function computeCommitCandidates(params: {
  requestedSerial?: unknown;
  reservationLeaseId?: string;
  activeSerials: Iterable<number>;
  otherActiveLeases: Record<string, PoSerialLease>;
}): number[] {
  // When the user supplies/edits a PO Serial No., strictly validate & honor THAT exact number.
  // Never silently override an edited serial to a stale counter value.
  if (
    params.requestedSerial !== undefined &&
    params.requestedSerial !== null &&
    String(params.requestedSerial).trim() !== ''
  ) {
    const check = validateRequestedPoSerial({
      requestedSerial: params.requestedSerial,
      activeSerials: params.activeSerials,
      otherActiveLeases: params.otherActiveLeases,
      ownLeaseId: params.reservationLeaseId,
    });
    if (!check.valid) {
      throw new Error(check.error);
    }
    return [check.serialNo];
  }

  const { activeSet } = normalizeActiveSerialSet(params.activeSerials);
  const base = computeReservationBaseCandidate({
    activeSerials: activeSet,
    activeLeases: params.otherActiveLeases,
    ownLeaseId: params.reservationLeaseId,
  });

  const candidates: number[] = [];
  let cursor = base;
  while (candidates.length < PO_SERIAL_LOOKAHEAD) {
    if (
      !activeSet.has(cursor) &&
      !isSerialClaimedByOtherLease(cursor, params.otherActiveLeases, params.reservationLeaseId)
    ) {
      candidates.push(cursor);
    }
    cursor += 1;
  }
  return candidates;
}

export function computeSequentialPoSerialBatch(params: {
  startSerial?: unknown;
  count: number;
  activeSerials: Iterable<number>;
  otherActiveLeases: Record<string, PoSerialLease>;
  ownLeaseId?: string;
}): { valid: true; serials: number[] } | { valid: false; error: string } {
  const safeCount = Math.max(1, Math.floor(params.count));
  const { activeSet } = normalizeActiveSerialSet(params.activeSerials);

  if (
    params.startSerial !== undefined &&
    params.startSerial !== null &&
    String(params.startSerial).trim() !== ''
  ) {
    const parsedStart = parsePositivePoSerial(params.startSerial);
    if (parsedStart === null) {
      return {
        valid: false,
        error: 'Starting PO Serial No. must be a positive whole integer (1, 2, 3...).',
      };
    }

    const serials: number[] = [];
    for (let i = 0; i < safeCount; i++) {
      const candidate = parsedStart + i;
      const check = validateRequestedPoSerial({
        requestedSerial: candidate,
        activeSerials: activeSet,
        otherActiveLeases: params.otherActiveLeases,
        ownLeaseId: params.ownLeaseId,
      });
      if (!check.valid) {
        return { valid: false, error: check.error };
      }
      serials.push(check.serialNo);
    }
    return { valid: true, serials };
  }

  const serials: number[] = [];
  const tempSet = new Set(activeSet);
  for (let i = 0; i < safeCount; i++) {
    const next = computeReservationBaseCandidate({
      activeSerials: tempSet,
      activeLeases: params.otherActiveLeases,
      ownLeaseId: params.ownLeaseId,
    });
    serials.push(next);
    tempSet.add(next);
  }
  return { valid: true, serials };
}

export function pickFirstUnclaimedCandidate(
  candidates: number[],
  claimedSet: Set<number>
): number {
  for (const c of candidates) {
    if (!claimedSet.has(c)) return c;
  }
  const maxChecked = candidates.length > 0 ? Math.max(...candidates) : 0;
  return maxChecked + 1;
}

export interface PoSerialItemLike {
  id: string;
  serialNo: number;
  createdAtMs?: number;
}

export interface PoResequenceAssignment {
  id: string;
  oldSerialNo: number;
  newSerialNo: number;
}

export function hasPoSerialGaps(activeSerials: Iterable<number>): boolean {
  const sorted = Array.from(activeSerials)
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i] !== i + 1) return true;
  }
  return false;
}

export function computePoResequencePlan(
  items: PoSerialItemLike[],
  extraStaleSerials: number[] = []
): {
  assignments: PoResequenceAssignment[];
  changed: PoResequenceAssignment[];
  staleOldSerials: number[];
  totalCount: number;
} {
  const sorted = [...items].sort((a, b) => {
    const diff = (Number(a.serialNo) || 0) - (Number(b.serialNo) || 0);
    if (diff !== 0) return diff;
    const timeDiff = (a.createdAtMs || 0) - (b.createdAtMs || 0);
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
  });

  const totalCount = sorted.length;
  const assignments: PoResequenceAssignment[] = sorted.map((item, idx) => ({
    id: item.id,
    oldSerialNo: Math.max(0, Math.floor(Number(item.serialNo) || 0)),
    newSerialNo: idx + 1,
  }));

  const changed = assignments.filter((a) => a.oldSerialNo !== a.newSerialNo);

  const staleSet = new Set<number>();
  for (const a of assignments) {
    if (a.oldSerialNo > totalCount) staleSet.add(a.oldSerialNo);
  }
  for (const raw of extraStaleSerials) {
    const n = Math.floor(Number(raw) || 0);
    if (n > totalCount) staleSet.add(n);
  }
  const staleOldSerials = Array.from(staleSet).sort((a, b) => a - b);

  return {
    assignments,
    changed,
    staleOldSerials,
    totalCount,
  };
}

