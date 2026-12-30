import type { FilingLedger } from "../ledger.types.ts";

/** Why an agent may not file now: the kind of hold, and its sentence. */
export type HoldReason = Readonly<{ why: "cap" | "tracker-full"; text: string }>;

/** What {@link agentFilingHold} reads: the ledger, how many agent requests were queued today, whether the tracker is full, the day's cap and the time (ms). */
export type HoldInput = Readonly<{ ledger: FilingLedger; requestedToday: number; trackerFull: boolean; dailyCap: number; now: number }>;
