import type { claimsFromEvents } from "../claims/claim-provenance.ts";
import type { LabelEvent } from "../claims/claim-provenance.types.ts";

/** A row with a number, which the flow readings merge by. */
export type NumberedRow = { number: number };

/** An issue row as the flow readings count it: when it was filed, and its close state. */
export type FlowIssueRow = { state?: string; createdAt?: string } & Partial<{ closedAt: string | null }>;

/** The options of the flow readings: the rows, the listing's cap and where it was read from, and the label events, or why they were not read. */
export type FlowReadingsInput = { rows: FlowListedRow[]; listLimit?: number; source?: string; capped?: boolean; events: Map<number, LabelEvent[]> | null; eventsError?: string; now: number; };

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

/** An issue row as the flow readings list it: its number, and its labels or their names. */
export type FlowListedRow = FlowIssueRow & NumberedRow & { labels?: { name: string }[]; labelNames?: string[] };
