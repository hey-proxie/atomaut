/**
 * The types of `sampling.ts`: one line of `figures.jsonl`.
 */
import type { LoopHoldFigures } from "../../../src/ticket-mode/loop-holds/loop-holds.types.ts";

/** One thread's loop delay over the window that ended at `at` (ms since the epoch). */
export type Window = Readonly<{ p99Ms: number; maxMs: number; windowMs: number; at: number }>;

/** One reading: when, how long the board took to give it, the two threads' loop delay, the age of the board thread's snapshot, its holds in the last hour, and the share of the last 10 s in which every task that was not idle waited for the disk (`diskFullPct`, null on a host that gives none). */
export type Sample = Readonly<{ at: number; tookMs: number; board: Window | null; requests: Window | null; snapshotAgeMs: number; holds: LoopHoldFigures | null; diskFullPct: number | null }>;

/** What of `/api/health` a sample is made from. */
export type HealthAnswer = Readonly<{ loop?: { board?: Window; requests?: Window }; boardSnapshotAgeMs?: number; figures?: { loopHolds?: LoopHoldFigures } }>;
