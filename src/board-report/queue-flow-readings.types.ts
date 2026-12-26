import type { claimsFromEvents } from "../claims/claim-provenance.ts";

/** A row with a number, which the flow readings merge by. */
export type NumberedRow = { number: number };

/** The close state of an issue: its state, and when it closed (an open issue has no close time). */
export type IssueCloseState = { state: string; closedAt?: string; };

/** An issue row as the flow readings count it: when it was filed, and its close state. */
export type FlowIssueRow = IssueCloseState & { createdAt?: string; };

/** The options of the flow readings: the rows, the listing's cap and where it was read from, and the label events, or why they were not read. */
export type FlowReadingsInput = { rows: any[]; listLimit?: number; source?: string; capped?: boolean; events: Map<number, any[]> | null; eventsError?: string; now: number; };

/** The issues filed and closed on one London day. */
export type DayCount = { day: string; filed: number; closed: number };

/** One claim on an issue, as the claim provenance reads it. */
export type ClaimOf = ReturnType<typeof claimsFromEvents>[number];

/** The waits from a row's `ready` label to its claim, in milliseconds, and the claims that could not be timed. */
export type ReadyToClaimWaits = { waitsMs: number[]; unmeasurable: number; };

/** What one claim is timed against: the claim, the claims before it on the same row, the row's `ready` times, and the window's start. */
export type MeasureClaimInput = { claim: ClaimOf; priorClaims: ClaimOf[]; readyAt: number[]; sinceMs: number; };

/** An open row as the age reading counts it: when it was filed, and its label names. */
export type OpenRowAgeInput = { createdAt?: string; labelNames: string[]; };
