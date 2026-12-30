/** A mirrored drift record before it is checked. */
export type UncheckedDrift = {
  checkedAt?: unknown; differences?: unknown; carryLost?: unknown; firstSeenAt?: unknown; unreadable?: unknown; reachable?: unknown; total?: unknown;
};

/** A mirrored drift record whose own fields are checked; each difference is checked as it is read. */
export type DriftRecord = {
  checkedAt: string; differences: Record<string, unknown>[]; carryLost: string[]; firstSeenAt: string | null; unreadable: string | null; reachable: number; total: number;
};
