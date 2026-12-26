import type { BoardRow } from "../index.types.ts";

/** What the exact-start read answers: the time of a move, no move (null), or a read that failed ("throws"). */
export type MilestoneMovesAnswer = { at: number | null } | null | "throws";

/** The inputs of one org-health tick in the exact-start tests; each may be left out to take its default. */
export type TickInputs = { rows: BoardRow[] | null; lastMerge?: number | null; moves?: MilestoneMovesAnswer };

/** A tracker issue event as the fake code host lists it: a label or a milestone changing, when, and whether it is a pull request. */
export type TrackerEvent = { at: string; event: string; label?: string; milestone?: number; pr?: boolean };

/** A closed pull request as the fake code host lists it, with the body that says which rows it closes. */
export type ClosedPull = { at: string; closedAt: string; body: string };
