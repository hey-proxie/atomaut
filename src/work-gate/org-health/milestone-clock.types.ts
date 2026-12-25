import type { milestoneClockFact } from "./milestone-clock-rows.ts";
import type { orgHealthOrders } from "../../org-health/fleet-build-readings.ts";
import type { readMilestoneMoves } from "./milestone-clock.ts";

/** The inputs of `exactMilestoneClock`: the tick's orders, the clock's fact and the last merge the tick read. */
export type ExactClockInput = {
  orders: ReturnType<typeof orgHealthOrders>; fact: ReturnType<typeof milestoneClockFact> | undefined; now: number; merge: LastMerge;
  readMoves: typeof readMilestoneMoves | undefined; log?: (line: string) => void;
};

/** The last merge the tick read: its time, `null` when none. */
export type LastMerge = { lastMergedAt: number | null; };

/** The inputs of `exactStartOf`: the moves reader, the clock's fact and the clock. */
export type ExactStartInput = { readMoves: typeof readMilestoneMoves; fact: NonNullable<ReturnType<typeof milestoneClockFact>>; now: number; };

/** The latest move of the milestone inside the window, `null` when nothing moved in it. */
export type MilestoneMoves = { at: number | null; };

/** The milestone the moves are read for: its number, its open rows and the window's start. */
export type MilestoneMovesInput = { primary: number; openRows: number[]; since: number; };

/** The seams of `readMilestoneMoves`: the runner, the tracker repository and the declared repositories. */
export type MilestoneMovesSeams = { run?: (commandArguments: string[]) => string; tracker?: string; repos?: string[]; };

/** The inputs of `milestoneMoveTimes`: the milestone, the window and the seams, all resolved. */
export type MilestoneMoveTimesInput = { primary: number; openRows: number[]; since: number; tracker: string; repos: string[]; run: (commandArguments: string[]) => string; };

/** The inputs of `addClosedMoves`: one repository's closed pull requests, read against the tracker's open rows. */
export type ClosedMovesInput = { repo: string; tracker: string; owned: Set<number>; since: number; run: (commandArguments: string[]) => string; };

/** The window's start, the earliest instant that could still matter. */
export type SinceWindow = { since: number; };

/** Reads one page of a newest-first list, by its page number. */
export type PageReader = (page: number) => unknown;

/** The inputs of `takeNewestPage`: the items gathered so far, the page reader and the window's start. */
export type TakeNewestPageInput = { items: unknown[]; readPage: PageReader; page: number; since: number; };

/** Where the clock reports an unknown reading: the signal's name and the log. */
export type ClockReportOptions = { signal: string; log: (line: string) => void; };

/** The clock's orders replaced by the exact reading: what renews them and the signals that trip alongside. */
export type ClockOrderReplacement = { signal: string; renewed: ReturnType<typeof orgHealthOrders>; first: ReturnType<typeof orgHealthOrders>[number]; also: string[]; };
