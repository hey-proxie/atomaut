
export type ReconcileInput = {
  prNumber: number; recordedVerdict: { code: number; reasonKinds: string[]; at: string; } | null;
  realOutcome: "ACCEPTED" | "REFUSED" | null; resolvedAt: string | null;
};

export type ReconciliationRecord = {
  prNumber: number; at: string; guardVerdict: "READY" | "REFUSED"; guardReasonKinds: string[];
  realOutcome: "ACCEPTED" | "REFUSED"; agreement: "AGREED" | "DISAGREED";
};

export type Unreconciled = { code: number; reason: string; record: null; };

export type Reconciliation = Unreconciled | { code: number; reason: null; record: ReconciliationRecord; };

/** The verdict the guard logged for a pull request, with when it was logged and the reasons' kinds. */
export type LoggedVerdict = { prNumber: number; at: string; code: number; reasonKinds: string[]; };
