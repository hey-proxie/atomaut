import { type CheckKind } from "./check-kind.ts";

/** The time figures of one kind of check: the runs that spent time in it, and its median, p90 and total. */
export type Figures = { runsWithTime: number; medianMs: number | null; p90Ms: number | null; totalMs: number | null };

/** What the check-time report holds: the measured runs, the unmeasured ones, and the figures for each kind of check. */
export type CheckTime = { measuredRuns: number; unmeasuredRuns: string[]; kinds: Record<CheckKind | "all", Figures> };

/** A time window in ms: from `since`, up to but not including `until`. */
export type Window = { since?: number; until?: number };
