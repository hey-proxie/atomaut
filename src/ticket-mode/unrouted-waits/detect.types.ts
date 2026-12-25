import type { WaitKind } from "./detect.ts";

/**
 * One wait on a person: its kind, a stable id, the ticket it is on, what waits, why, and since when (null when the board records no start). The id is stable, so the sweep can remember when it first saw the case. Where the board records when a wait began (`waitSince`, `unmergedSince`, a later `armAskedAt`, a working note's `at`), that is `since`; otherwise the sweep's own first sight stands in for it.
 */
export type WaitCase = Readonly<{ kind: WaitKind; id: string; ticket: string; what: string; why: string; since: number | null }>;

/** A case that has lasted past the limit, with the time it began. */
export type FiringWait = WaitCase & Readonly<{ since: number }>;
